/* 系统中控前端引擎 — Harness UI 视觉规范标杆实现（2×2 总览 + 按需钻取二级页 + 4 态联动换肤） */
(function () {
  'use strict';

  const PALETTE_STORAGE_KEY = 'harness_ui_palette_v1';
  const LEGACY_PALETTE_KEY = 'system_control_palette_v1';
  const VALID_MODES = new Set(['auto', 'her', 'spring', 'night']);

  function normalizePaletteMode(raw) {
    if (raw === 'sky') return 'her';
    if (VALID_MODES.has(raw)) return raw;
    return 'auto';
  }

  function readSavedPaletteMode() {
    try {
      const v = localStorage.getItem(PALETTE_STORAGE_KEY);
      if (v) return normalizePaletteMode(v);
      const legacy = localStorage.getItem(LEGACY_PALETTE_KEY);
      if (legacy) {
        const mapped = normalizePaletteMode(legacy);
        localStorage.setItem(PALETTE_STORAGE_KEY, mapped);
        return mapped;
      }
    } catch {}
    return 'auto';
  }

  function savePaletteMode(mode) {
    try { localStorage.setItem(PALETTE_STORAGE_KEY, mode); } catch {}
  }

  function resolveEffectivePalette(mode, hostSkin) {
    if (mode === 'her' || mode === 'spring' || mode === 'night') return mode;
    return hostSkin === 'night' ? 'night' : 'her';
  }

  function esc(str) {
    return String(str == null ? '' : str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function renderInlineMd(raw) {
    let s = esc(raw);
    s = s.replace(/\[([^\]]+)\]\((file:\/\/[^)]+|https?:\/\/[^)]+|conversation:\/\/[^)]+)\)/g, (_m, label, url) => {
      if (url.startsWith('http')) return `<a href="${url}" target="_blank" rel="noopener">${label}</a>`;
      return `<span class="hc-md-chip">${label}</span>`;
    });
    s = s.replace(/`([^`]+)`/g, '<code>$1</code>');
    s = s.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
    s = s.replace(/(^|[^*])\*([^*]+)\*(?!\*)/g, '$1<em>$2</em>');
    return s;
  }

  function renderMarkdownDoc(md) {
    if (!md || !md.trim()) return '<p class="hc-dim-sm">（空文档）</p>';
    let text = md.replace(/\r\n/g, '\n');
    let html = '';

    const fmMatch = text.match(/^---\n([\s\S]*?)\n---\n?/);
    if (fmMatch) {
      const pairs = fmMatch[1]
        .split('\n')
        .map((l) => l.trim())
        .filter(Boolean)
        .map((l) => {
          const i = l.indexOf(':');
          return i > 0 ? [l.slice(0, i).trim(), l.slice(i + 1).trim()] : null;
        })
        .filter(Boolean);
      if (pairs.length) {
        html += `<div class="hc-md-frontmatter">${pairs.map(([k, v]) => `<span><span class="hc-md-fm-k">${esc(k)}:</span> ${esc(v)}</span>`).join('')}</div>`;
      }
      text = text.slice(fmMatch[0].length);
    }

    const lines = text.split('\n');
    let inCode = false;
    let codeBuf = [];
    let inUl = false;
    let inOl = false;
    let quoteBuf = [];
    let tableBuf = [];

    const flushLists = () => {
      if (inUl) { html += '</ul>'; inUl = false; }
      if (inOl) { html += '</ol>'; inOl = false; }
    };
    const flushQuote = () => {
      if (!quoteBuf.length) return;
      html += `<blockquote>${quoteBuf.map((q) => renderInlineMd(q)).join('<br/>')}</blockquote>`;
      quoteBuf = [];
    };
    const flushTable = () => {
      if (!tableBuf.length) return;
      const rows = tableBuf.filter((r) => !/^\s*\|?[\s:-]+\|[\s|:-]*$/.test(r));
      if (rows.length) {
        html += '<table>';
        rows.forEach((r, idx) => {
          const cells = r.replace(/^\||\|$/g, '').split('|').map((c) => c.trim());
          const tag = idx === 0 ? 'th' : 'td';
          html += `<tr>${cells.map((c) => `<${tag}>${renderInlineMd(c)}</${tag}>`).join('')}</tr>`;
        });
        html += '</table>';
      }
      tableBuf = [];
    };

    for (const line of lines) {
      const trim = line.trim();
      if (trim.startsWith('```')) {
        flushLists(); flushQuote(); flushTable();
        if (!inCode) { inCode = true; codeBuf = []; }
        else { html += `<pre><code>${esc(codeBuf.join('\n'))}</code></pre>`; inCode = false; }
        continue;
      }
      if (inCode) { codeBuf.push(line); continue; }

      if (/^\s*\|.*\|\s*$/.test(line)) {
        flushLists(); flushQuote();
        tableBuf.push(trim);
        continue;
      } else if (tableBuf.length) {
        flushTable();
      }

      if (trim.startsWith('> ')) {
        flushLists();
        quoteBuf.push(trim.slice(2));
        continue;
      } else if (quoteBuf.length) {
        flushQuote();
      }

      if (!trim) { flushLists(); continue; }
      if (/^---+$/.test(trim)) { flushLists(); html += '<hr />'; continue; }

      const hMatch = trim.match(/^(#{1,4})\s+(.+)$/);
      if (hMatch) {
        flushLists();
        const lvl = hMatch[1].length;
        html += `<h${lvl}>${renderInlineMd(hMatch[2])}</h${lvl}>`;
        continue;
      }
      const ulMatch = trim.match(/^[-*•]\s+(.+)$/);
      if (ulMatch) {
        if (inOl) { html += '</ol>'; inOl = false; }
        if (!inUl) { html += '<ul>'; inUl = true; }
        html += `<li>${renderInlineMd(ulMatch[1])}</li>`;
        continue;
      }
      const olMatch = trim.match(/^\d+[.)]\s+(.+)$/);
      if (olMatch) {
        if (inUl) { html += '</ul>'; inUl = false; }
        if (!inOl) { html += '<ol>'; inOl = true; }
        html += `<li>${renderInlineMd(olMatch[1])}</li>`;
        continue;
      }
      flushLists();
      html += `<p>${renderInlineMd(trim)}</p>`;
    }
    if (inCode) html += `<pre><code>${esc(codeBuf.join('\n'))}</code></pre>`;
    flushLists();
    flushQuote();
    flushTable();
    return html;
  }

  window.createHarnessControlUI = function createHarnessControlUI(opts) {
    const mount = opts.mount;
    const hostEl = opts.hostEl || null;
    const navTestId = opts.navTestId || 'sidebar-nav-item-system-control';
    const rpc = opts.rpc;
    const standalone = Boolean(opts.standalone);
    const getAnchorRect = opts.getAnchorRect || null;
    const onNavigate = opts.onNavigate || null;
    const onOpenChange = opts.onOpenChange || null;
    const HC_GEOM_KEY = 'hc-window-geom-v3';

    function detectSystemSkin() {
      return window.matchMedia?.('(prefers-color-scheme: dark)')?.matches ? 'night' : 'her';
    }

    function loadHcGeom() {
      try { return JSON.parse(localStorage.getItem(HC_GEOM_KEY) || 'null'); } catch { return null; }
    }
    function saveHcGeom(g) {
      try { localStorage.setItem(HC_GEOM_KEY, JSON.stringify(g)); } catch {}
    }
    const MODULE_ID = 'system-control';
    function resolveHcGeom(saved = state.geom) {
      const isSubView = Boolean(state && state.view && state.view !== 'home');
      const vhNow = window.innerHeight || 800;
      const subMinAutoH = Math.min(740, Math.max(560, Math.round(vhNow * 0.82)));
      if (window.HarnessLayout && typeof window.HarnessLayout.resolvePanelGeom === 'function') {
        const g = window.HarnessLayout.resolvePanelGeom(MODULE_ID, {
          saved,
          getAnchorRect: saved?.left == null ? getAnchorRect : null,
          minW: 560,
          minH: 320,
          minAutoH: isSubView ? subMinAutoH : 260,
          maxAutoH: isSubView ? Math.max(subMinAutoH, vhNow - 36) : Math.min(640, vhNow - 36),
          autoHeight: true,
          widthRatio: 0.46,
          minDefaultW: 600,
          maxDefaultW: 760,
        });
        return {
          w: g.w,
          h: g.h,
          left: g.left,
          top: g.top,
          maxH: g.maxH,
          minAutoH: g.minAutoH,
          autoHeight: g.autoHeight,
          manualH: g.manualH,
        };
      }
      const vw = window.innerWidth || 1280;
      const vh = window.innerHeight || 800;
      const rect = saved?.left == null && getAnchorRect ? getAnchorRect() : null;
      const defL = rect && rect.right > 0 ? Math.round(rect.right + 10) : 244;
      const defW = Math.min(760, Math.max(600, Math.round(vw * 0.46)));
      const defH = isSubView ? Math.max(subMinAutoH, vh - 36) : Math.min(640, Math.max(440, vh - 36));
      const manualH = Boolean(saved?.manualH && Number.isFinite(saved?.h));
      const w = Math.min(vw - 24, Math.max(560, Number.isFinite(saved?.w) ? saved.w : defW));
      const h = Math.min(vh - 24, Math.max(320, Number.isFinite(saved?.h) ? saved.h : defH));
      const left = Math.max(12, Math.min(saved?.left != null ? Number(saved.left) : defL, vw - w - 12));
      const top = Math.max(12, Math.min(saved?.top != null ? Number(saved.top) : 18, vh - (manualH ? h : 260) - 12));
      const maxH = Math.max(1, Math.min(vh - top - 12, isSubView ? vh - 36 : Math.min(640, vh - 36)));
      return {
        w: Math.round(w),
        h: Math.round(Math.min(h, maxH)),
        left: Math.round(left),
        top: Math.round(top),
        maxH: Math.round(maxH),
        minAutoH: Math.min(isSubView ? subMinAutoH : 260, Math.round(maxH)),
        autoHeight: !manualH,
        manualH,
      };
    }

    const initialMode = readSavedPaletteMode();
    const initialHostSkin = detectSystemSkin();

    const state = {
      open: standalone,
      geom: null,
      paletteMode: initialMode,
      hostSkin: initialHostSkin,
      palette: resolveEffectivePalette(initialMode, initialHostSkin),
      // 极简路由：home | xray | health | files | board
      view: 'home',
      xraySub: 'samples', // samples | loop
      healthSub: 'check', // check | ops
      filesSub: 'docs', // docs | skills
      boardSub: 'issues', // issues | ideas
      loading: false,
      data: null,
      // Skill 管理专属状态
      skillsData: null,
      skillsLoading: false,
      skillsDays: 30,
      skillsFilter: 'all', // all | called | duplicated | shared | heavy | optimize
      skillsSort: 'calls', // calls | size | name
      skillQuery: '',
      // 本地全文秒搜状态（0 Token SQLite FTS5）
      localSearchQuery: '',
      localSearchScope: 'all', // all | docs | memory | sessions
      localSearchLoading: false,
      localSearchData: null,
      localSearchSeq: 0,
      localSearchTimer: null,
      localSearchComposing: false,
      // 渐进披露折叠状态
      showPassedHealth: false,
      showSkippedHealth: true,
      switchingWorkspace: false,
      showLoopRuns: false,
      showReleases: false,
      // 筛选条件
      statusFilter: '全部',
      ideaFilter: '全部',
      loopStatusFilter: '全部',
      loopMinCount: 0,
      xraySessions: null,
      xrayLoading: false,
      xrayScope: 'recent',
      xrayCustomPrompt: '',
      // 菜单、弹窗与提示
      openMenuKey: '',
      settingsOpen: false,
      skinMenuOpen: false,
      skinDrop: '',
      modal: null,
      toast: '',
    };

    let toastTimer = null;
    const root = document.createElement('div');
    root.className = 'hc-root';
    mount.appendChild(root);

    function applyThemeAttributes() {
      const sh = root.querySelector('.hc-shell');
      if (window.HarnessThemeBus) {
        const eff = window.HarnessThemeBus.applyToElements(
          standalone ? [document.documentElement, root, sh] : [root, sh],
          MODULE_ID,
        );
        state.palette = eff.legacyPalette;
        return eff;
      }
      root.setAttribute('data-palette', state.palette);
      if (sh) sh.setAttribute('data-palette', state.palette);
      if (standalone) document.documentElement.setAttribute('data-palette', state.palette);
      return null;
    }

    let unsubThemeBus = null;
    if (window.HarnessThemeBus) {
      unsubThemeBus = window.HarnessThemeBus.subscribe(() => {
        applyThemeAttributes();
        if (state.open) render();
      });
    }

    function applyPaletteMode(mode, { broadcast = false, persist = false } = {}) {
      const nextMode = normalizePaletteMode(mode);
      const nextPalette = resolveEffectivePalette(nextMode, state.hostSkin);
      const changed = state.paletteMode !== nextMode || state.palette !== nextPalette;
      state.paletteMode = nextMode;
      state.palette = nextPalette;
      if (window.HarnessThemeBus && persist) {
        window.HarnessThemeBus.setModuleOverride(MODULE_ID, { family: 'suite', variant: nextMode });
        applyThemeAttributes();
        return true;
      }
      if (persist) savePaletteMode(nextMode);
      if (standalone) {
        document.documentElement.setAttribute('data-palette', state.palette);
      }
      if (broadcast) {
        try {
          window.dispatchEvent(new CustomEvent('harness:palette-change', { detail: { mode: nextMode } }));
        } catch {}
      }
      return changed;
    }

    if (standalone) {
      applyThemeAttributes();
    }

    function showToast(msg) {
      state.toast = msg;
      render();
      clearTimeout(toastTimer);
      toastTimer = setTimeout(() => {
        state.toast = '';
        const tw = root.querySelector('.hc-toast-wrap');
        if (tw) tw.remove();
        else render();
      }, 2800);
    }

    async function loadSnapshot(saveHealth = false) {
      state.loading = true;
      render();
      const res = await rpc('snapshot', { save_health: saveHealth });
      state.loading = false;
      if (res && res.ok) {
        state.data = res;
        if (res.xray && res.xray.sessions) {
          state.xraySessions = res.xray.sessions;
        }
      } else {
        showToast((res && res.error) || '加载数据失败');
      }
      render();
    }

    async function sendToChat(title, prompt) {
      const res = await rpc('start_conversation', { title, prompt });
      if (res && res.ok) {
        if (res.conversation_id && window.__praiseMe?.trackSession) {
          window.__praiseMe.trackSession({
            pluginId: 'system-control',
            conversationId: res.conversation_id,
            featureName: title || '系统中控任务',
            intent: title || String(prompt || '').slice(0, 60),
          });
        }
        if (res.copied) showToast('已复制指令到剪贴板，可粘贴到新对话');
        else if (res.conversation_id && onNavigate) onNavigate(res.conversation_id);
        else showToast('已发往新对话');
      } else {
        showToast((res && res.error) || '发送失败');
      }
    }

    async function loadXraySessions() {
      state.xrayLoading = true;
      render();
      const res = await rpc('xray_sessions', {});
      state.xrayLoading = false;
      if (res && res.ok) state.xraySessions = res;
      else showToast((res && res.error) || '加载会话列表失败');
      render();
    }

    async function loadSkillsInventory(force = false) {
      state.skillsLoading = true;
      render();
      const res = await rpc('skills_inventory', { days: state.skillsDays, force });
      state.skillsLoading = false;
      if (res && res.ok) state.skillsData = res;
      else showToast((res && res.error) || '加载 Skill 列表失败');
      render();
    }

    async function startXrayTestSession(payload) {
      showToast('正在发起隔离测试会话…');
      const res = await rpc('xray_start_test', { ...payload, hide_engineering: true });
      if (res && res.ok) {
        if (res.copied) showToast('已复制透视测试指令，请粘贴到新会话运行');
        else if (res.conversation_id && onNavigate) {
          showToast('已发起测试会话，正在跳转…');
          onNavigate(res.conversation_id);
        } else {
          showToast('已发起测试会话');
        }
      } else {
        showToast((res && res.error) || '发起测试会话失败');
      }
    }

    function openConfirmModal(title, desc, onConfirm) {
      state.openMenuKey = '';
      state.modal = { type: 'confirm', title, desc, onConfirm };
      render();
    }

    function openOutputModal(title, content, extraPrompt) {
      state.openMenuKey = '';
      state.modal = { type: 'output', title, content, extraPrompt: extraPrompt || null };
      render();
    }

    function renderMoreMenu(key, items) {
      if (!items || !items.length) return '';
      const isOpen = state.openMenuKey === key;
      return `
        <div class="hc-more-wrap">
          <button class="h-ibtn h-ibtn--ghost h-ibtn--sm" data-menu-toggle="${esc(key)}" data-tip="更多操作" aria-label="更多操作">
            <i class="h-i" data-i="more" data-s="16"></i>
          </button>
          ${isOpen ? `
            <div class="h-menu h-glass h-glass--pop hc-more-pop" role="menu">
              ${items.map((it) => `
                <button class="h-menu__item ${it.danger ? 'is-danger' : ''}" ${it.attrs || ''}>${esc(it.label)}</button>
              `).join('')}
            </div>
          ` : ''}
        </div>
      `;
    }

    function findLinkedIssueForHealth(item) {
      const issues = (state.data && state.data.board && state.data.board.issues) || [];
      const name = (item && item.name) || '';
      if (!name) return null;
      return issues.find((iss) => {
        if (!iss || !iss.status || /已关闭|已完成|已归档/.test(iss.status)) return false;
        const title = String(iss.title || '');
        if (title.includes(`修复体检异常：${name}`) || title.includes(`修复体检异常:${name}`)) return true;
        if (iss.category === '可观测与体检' && title.includes(name)) return true;
        return false;
      }) || null;
    }

    function collectAnomalies() {
      const d = state.data;
      if (!d) return { total: 0, trackedCount: 0, failCount: 0, healthItems: [], trackedHealthItems: [], conflicts: [], errorSvcs: [] };
      const rawHealthItems = ((d.health && d.health.items) || []).filter((x) => x.status === 'WARN' || x.status === 'FAIL');
      const healthItems = [];
      const trackedHealthItems = [];
      rawHealthItems.forEach((it) => {
        const linked = findLinkedIssueForHealth(it);
        if (linked) trackedHealthItems.push({ ...it, linkedIssue: linked });
        else healthItems.push(it);
      });
      const conflicts = (d.board && d.board.conflicts) || [];
      const errorSvcs = ((d.ops && d.ops.services) || []).filter((s) => s.status === 'error');
      const hasUntrackedSvc = healthItems.some((x) => x.id === 'services' || x.name === '守护进程与定时任务');
      const failCount = healthItems.filter((x) => x.status === 'FAIL').length + (hasUntrackedSvc ? errorSvcs.length : 0);
      return {
        total: healthItems.length + conflicts.length,
        trackedCount: trackedHealthItems.length,
        failCount,
        healthItems,
        trackedHealthItems,
        conflicts,
        errorSvcs,
      };
    }

    function renderSparkline(history) {
      const pts = (history || []).slice(-12);
      if (pts.length < 2) {
        const s = pts[0] ? pts[0].score : 0;
        return `<div class="hc-dim-sm">当前已记录 1 次快照（${s} 分），后台每隔 6 小时会自动采样。</div>`;
      }
      const w = 420, h = 76, pad = 14;
      const step = (w - pad * 2) / (pts.length - 1);
      const coords = pts.map((p, idx) => {
        const x = pad + idx * step;
        const y = h - pad - (Math.max(0, Math.min(100, p.score)) / 100) * (h - pad * 2);
        return { x: Math.round(x), y: Math.round(y), ...p };
      });
      const poly = coords.map((c) => `${c.x},${c.y}`).join(' ');
      const circles = coords.map((c) => `<circle cx="${c.x}" cy="${c.y}" r="3.4" fill="var(--info)"><title>${esc(c.ts)}：${c.score}分</title></circle>`).join('');
      return `
        <svg viewBox="0 0 ${w} ${h}" class="hc-sparkline-svg">
          <line x1="${pad}" y1="${h - pad}" x2="${w - pad}" y2="${h - pad}" stroke="var(--line-2)" stroke-dasharray="3 3"/>
          <polyline fill="none" stroke="var(--info)" stroke-width="2.2" points="${poly}" />
          ${circles}
        </svg>
        <div class="hc-sparkline-axis">
          <span>${esc(coords[0].ts)} (${coords[0].score}分)</span>
          <span>最新 ${esc(coords[coords.length - 1].ts)} (${coords[coords.length - 1].score}分)</span>
        </div>
      `;
    }

    function scoreColorVar(score) {
      return score >= 85 ? 'var(--success)' : (score >= 65 ? 'var(--warning)' : 'var(--danger)');
    }

    /* ─────────── 首页：2×2 状态卡（只有状态卡带色晕） ─────────── */
    function renderHomeView(d) {
      const b = d.board;
      const h = d.health;
      const m = d.modules;
      const o = d.ops;
      const lp = d.loop || {};
      const lpCounts = lp.counts || {};
      const xrayPinnedCnt = (state.xraySessions && state.xraySessions.pinned && state.xraySessions.pinned.length) || 0;
      const xrayRecentCnt = (state.xraySessions && state.xraySessions.recent && state.xraySessions.recent.length) || 0;
      const runningSvcs = (o.services || []).filter((s) => s.status === 'running').length;
      const entryItems = ((m.layers || []).find((l) => l.id === 'entry') || {}).items || [];
      const topEntries = entryItems.slice(0, 2);
      const totalIssues = Math.max(1, b.counts.total || 1);
      const pctClosed = Math.round((b.counts.closed * 100) / totalIssues);
      const pctTesting = Math.round((b.counts.testing * 100) / totalIssues);
      const pctPending = Math.max(0, 100 - pctClosed - pctTesting);
      const healthTone = h.score >= 85 ? 'var(--tone-jade)' : (h.score >= 70 ? 'var(--tone-amber)' : 'var(--tone-rose)');

      return `
        <section class="h-group">
          <div class="h-row">
            <div class="h-row__main">
              <div class="h-row__title">个人主工作区</div>
              <div class="h-row__sub hc-workspace">${esc(d.workspaceDir)}</div>
            </div>
            <button class="h-btn h-btn--soft h-btn--sm" data-act="workspace-edit" data-tip="更换全局规则、记忆与角色库所在的文件夹">切换主工作区</button>
          </div>
          ${state.switchingWorkspace ? `<div class="h-row">
            <input class="h-input" id="hc-workspace" aria-label="已有工作区路径" value="${esc(d.workspaceDir)}" />
            <button class="h-btn h-btn--ghost" data-act="workspace-edit">取消</button>
            <button class="h-btn h-btn--ink" data-act="workspace-save">确认切换</button>
          </div>` : ''}
        </section>
        <section class="h-grid h-grid--2">
          <button class="h-card h-card--stack h-card--link hc-home-card" data-open-view="xray">
            <div class="h-card__head">
              <span class="h-tile"><i class="h-i" data-i="search" data-s="18"></i></span>
              <div class="h-gap">
                <h3 class="h-card__title">上下文透视与观察池</h3>
                <p class="h-card__desc">回看每轮对话加载了哪些规则与资料，定位模型跑偏原因，沉淀优化方向。</p>
              </div>
              <i class="h-i" data-i="arrow-r" data-s="16"></i>
            </div>
            <div class="h-stats">
              <span class="h-kpi__num">${xrayPinnedCnt}<small>组典型样本</small></span>
              <span class="h-kpi__num">${lpCounts.suggestions || 0}<small>条优化方向</small></span>
            </div>
            <div class="hc-home-foot">
              <div class="h-card__tags">
                <span class="h-badge h-badge--info">高频共性 ${lpCounts.high_confidence || 0} 条</span>
                <span class="h-badge">近期对话 ${xrayRecentCnt} 场</span>
                <span class="h-badge">已转需求 ${lpCounts.promoted || 0} 条</span>
              </div>
            </div>
          </button>

          <button class="h-card h-card--stack h-card--link h-card--tone hc-home-card" style="--tone:${healthTone}" data-open-view="health">
            <div class="h-card__head">
              <span class="h-tile" style="--tone:${healthTone}"><i class="h-i" data-i="pulse" data-s="18"></i></span>
              <div class="h-gap">
                <h3 class="h-card__title">系统健康与后台运行</h3>
                <p class="h-card__desc">检查规则体积、技能冗余、飞书同步与常驻守护进程，直接看异常或重启。</p>
              </div>
              <i class="h-i" data-i="arrow-r" data-s="16"></i>
            </div>
            <div class="h-stats">
              <span class="h-kpi__num">${h.score}<small>/ 100 健康分</small></span>
              <span class="h-kpi__num">${runningSvcs}/${o.services.length}<small>项运行中</small></span>
            </div>
            <div class="hc-home-foot">
              <div class="hc-dim-bars">
                ${(h.dimensions || []).map((dim) => `
                  <div class="hc-dim-col">
                    <div class="hc-dim-lbl"><span>${esc(dim.name.slice(0, 2))}</span><span>${dim.score}</span></div>
                    <div class="h-bar"><i style="--v:${dim.score}%;--c:${scoreColorVar(dim.score)}"></i></div>
                  </div>
                `).join('')}
              </div>
            </div>
          </button>

          <button class="h-card h-card--stack h-card--link hc-home-card" data-open-view="files">
            <div class="h-card__head">
              <span class="h-tile"><i class="h-i" data-i="file" data-s="18"></i></span>
              <div class="h-gap">
                <h3 class="h-card__title">规则、记忆与技能文档</h3>
                <p class="h-card__desc">集中翻看工作间规则、人格记忆、全部角色与技能说明，支持原地编辑备份。</p>
              </div>
              <i class="h-i" data-i="arrow-r" data-s="16"></i>
            </div>
            <div class="h-stats">
              <span class="h-kpi__num">${m.summary.roles}<small>个现役角色</small></span>
              <span class="h-kpi__num">${m.summary.skills}<small>个可用技能</small></span>
            </div>
            <div class="hc-home-foot">
              <div class="h-card__tags">
                ${topEntries.map((e) => `<span class="h-badge">${esc(e.name.split('（')[0])} ${e.size_kb} KB</span>`).join('')}
                <span class="h-badge">本地插件 ${m.summary.plugins} 个</span>
              </div>
            </div>
          </button>

          <button class="h-card h-card--stack h-card--link hc-home-card" data-open-view="board">
            <div class="h-card__head">
              <span class="h-tile"><i class="h-i" data-i="board" data-s="18"></i></span>
              <div class="h-gap">
                <h3 class="h-card__title">迭代需求与灵感记录</h3>
                <p class="h-card__desc">跟进系统改进需求的待处理、待实测与关闭进度，随手记录外部好玩法。</p>
              </div>
              <i class="h-i" data-i="arrow-r" data-s="16"></i>
            </div>
            <div class="h-stats">
              <span class="h-kpi__num">${b.counts.pending}<small>条待处理</small></span>
              <span class="h-kpi__num">${b.counts.testing}<small>条待新窗实测</small></span>
            </div>
            <div class="hc-home-foot">
              <div class="h-bar" data-tip="已关闭 ${b.counts.closed} / 待实测 ${b.counts.testing} / 待处理 ${b.counts.pending}">
                <i style="--v:${pctClosed}%;--c:var(--success)"></i>
                <i style="--v:${pctTesting}%;--c:var(--info)"></i>
                <i style="--v:${pctPending}%;--c:var(--warning)"></i>
              </div>
              <div class="h-card__tags">
                <span class="h-badge">已关闭 ${b.counts.closed} 条</span>
                <span class="h-badge h-badge--warning">灵感池 ${b.counts.ideas} 条</span>
              </div>
            </div>
          </button>
        </section>
      `;
    }

    /* ─────────── 二级页 1：上下文透视与观察池 ─────────── */
    function renderXrayView(loop) {
      const list = state.xraySessions;
      const recommended = (list && (list.recommended || list.pinned)) || [];
      const recent = (list && list.recent) || [];
      const items = state.xrayScope === 'recommended' ? recommended : recent;
      const sugCnt = (loop && loop.counts && loop.counts.suggestions) || 0;

      const subhead = `
        <div class="h-subhead">
          <button class="h-ibtn" data-open-view="home" aria-label="返回" data-tip="返回"><i class="h-i" data-i="arrow-l" data-s="18"></i></button>
          <h2 class="h-subhead__title">${state.xraySub === 'samples' ? '上下文透视' : '测试观察池'}</h2>
          <span class="h-subhead__desc">${state.xraySub === 'samples' ? `近期 ${recent.length} · 系统推荐 ${recommended.length}` : `共 ${sugCnt} 条方向`}</span>
          <div class="h-subhead__acts">
            ${state.xraySub === 'samples'
              ? `<button class="h-btn h-btn--soft h-btn--sm" data-act="xray-refresh" data-tip="重新扫描本机对话日志"><i class="h-i" data-i="sync" data-s="14"></i>刷新列表</button>`
              : `<button class="h-btn h-btn--ghost h-btn--sm" data-act="loop-view-digest" data-tip="查看浓缩 Markdown 摘要"><i class="h-i" data-i="file" data-s="14"></i>看摘要</button>
                 <button class="h-btn h-btn--ink h-btn--sm" data-act="loop-open-new" data-tip="记录一条新的测试提纯卡片"><i class="h-i" data-i="plus" data-s="14"></i>记新测试</button>`
            }
          </div>
        </div>
      `;

      if (state.xraySub === 'samples') {
        return `
          ${subhead}
          <div class="h-toolbar">
            <div class="h-seg h-seg--sm" role="tablist">
              <button class="is-on" data-sub="xray:samples">上下文透视</button>
              <button data-sub="xray:loop">测试观察池 <em>${sugCnt}</em></button>
            </div>
            <div class="h-chips">
              <button class="h-chip ${state.xrayScope === 'recent' ? 'is-on' : ''}" data-act="xray-scope" data-scope="recent">近期会话 <em>${recent.length}</em></button>
              <button class="h-chip ${state.xrayScope === 'recommended' ? 'is-on' : ''}" data-act="xray-scope" data-scope="recommended">系统推荐 <em>${recommended.length}</em></button>
            </div>
          </div>

          <div class="h-card h-card--stack">
            <div class="hc-xray-launch">
              <input id="hc-xray-custom-input" class="h-input" placeholder="输入一句话，发起带上下文透视块的隔离测试对话…" value="${esc(state.xrayCustomPrompt)}" />
              <button class="h-btn h-btn--ink" data-act="xray-launch-custom" data-tip="新建隔离测试对话并附带透视块">发测试会话</button>
            </div>
            <div class="hc-dim">点每张卡片右侧展开图标，在流式对话大窗口里细看每轮加载的规则与上下文。</div>
          </div>

          <div class="h-grid h-grid--2">
            ${items.length ? items.map((s) => `
              <article class="h-card hc-xray-compact">
                <div class="hc-xray-compact-main">
                  <div class="hc-xray-compact-title" data-tip="${esc(s.title)}">
                    ${s.code ? `<span class="h-id">${esc(s.code)}</span>` : ''}
                    <span class="hc-ellipsis">${esc(s.title)}</span>
                  </div>
                  <div class="hc-xray-compact-meta">
                    <span class="h-badge ${s.group === 'drift' ? 'h-badge--danger' : s.group === 'flow' ? 'h-badge--success' : ''}">${esc(s.group_label)}</span>
                    <span>${s.turns} 轮 · ${(s.max_tokens / 1000).toFixed(0)}K${s.friction_turns ? ` · 纠偏 ${s.friction_turns} 轮` : ''}</span>
                  </div>
                </div>
                <div class="hc-xray-compact-acts">
                  <button class="h-ibtn h-ibtn--sm" data-act="xray-open-board" data-sid="${esc(s.session_id)}" aria-label="全屏透视" data-tip="在全屏流式透视窗口打开详情">
                    <i class="h-i" data-i="expand" data-s="14"></i>
                  </button>
                  ${renderMoreMenu(`xray-${s.session_id}`, [
                    { label: '新对话复盘', attrs: `data-act="xray-launch-sample" data-sid="${esc(s.session_id)}"` },
                    { label: '记入观察池', attrs: `data-act="loop-open-new" data-sid="${esc(s.session_id)}" data-sample="${esc(s.title)}"` },
                  ])}
                </div>
              </article>
            `).join('') : `<div class="h-empty"><p class="h-empty__line">${state.xrayLoading ? '正在扫描会话…' : '暂无可透视会话——在 Antigravity 聊过至少 1 轮后会自动出现在这里，也可直接在上方发起隔离测试对话。'}</p></div>`}
          </div>
        `;
      }

      // 测试观察池子页
      if (!loop || !loop.ok) {
        return `${subhead}<div class="h-empty"><p class="h-empty__line">尚未加载观察池数据。</p></div>`;
      }
      const c = loop.counts || {};
      const statusMap = {
        observing: { label: '观察中', cls: 'h-badge--info' },
        ready: { label: '待优化', cls: 'h-badge--warning' },
        promoted: { label: '已转看板', cls: 'h-badge--success' },
        dismissed: { label: '暂不采用', cls: '' },
      };
      const confCls = (conf) => (conf === '高频共性' ? 'h-badge--danger' : conf === '重复出现' ? 'h-badge--warning' : 'h-badge--info');
      let sugs = (loop.suggestions || []).slice();
      if (state.loopStatusFilter !== '全部') sugs = sugs.filter((s) => s.status === state.loopStatusFilter);
      else sugs = sugs.filter((s) => s.status !== 'dismissed');
      if (state.loopMinCount > 0) sugs = sugs.filter((s) => (s.evidence_count || 0) >= state.loopMinCount);
      const runs = loop.runs || [];

      return `
        ${subhead}
        <div class="h-toolbar">
          <div class="h-seg h-seg--sm" role="tablist">
            <button data-sub="xray:samples">上下文透视</button>
            <button class="is-on" data-sub="xray:loop">测试观察池 <em>${sugCnt}</em></button>
          </div>
          <div class="h-chips">
            ${[
              ['全部', '有效全部'],
              ['ready', '待优化'],
              ['observing', '观察中'],
              ['promoted', '已转看板'],
            ].map(([k, lbl]) => `<button class="h-chip ${state.loopStatusFilter === k ? 'is-on' : ''}" data-loop-status="${k}">${lbl}</button>`).join('')}
            <button class="h-chip ${state.loopMinCount === 3 ? 'is-on' : ''}" data-act="loop-toggle-min" data-min="3">高频 ≥3 <em>${c.high_confidence || 0}</em></button>
          </div>
          <button class="h-btn h-btn--ghost h-btn--sm" data-act="loop-chat-review" data-tip="带着沉淀摘要开新对话集中评估">开对话评估</button>
        </div>

        <div class="h-grid h-grid--2">
          ${sugs.map((s) => {
            const stInfo = statusMap[s.status] || { label: s.status, cls: '' };
            const more = [];
            if (s.status === 'observing') more.push({ label: '标为待优化', attrs: `data-act="loop-set-status" data-id="${esc(s.id)}" data-next="ready"` });
            if (s.status === 'ready') more.push({ label: '退回观察', attrs: `data-act="loop-set-status" data-id="${esc(s.id)}" data-next="observing"` });
            if (s.status !== 'dismissed' && s.status !== 'promoted') more.push({ label: '暂不采用', danger: true, attrs: `data-act="loop-set-status" data-id="${esc(s.id)}" data-next="dismissed"` });
            if (s.status === 'dismissed') more.push({ label: '恢复观察', attrs: `data-act="loop-set-status" data-id="${esc(s.id)}" data-next="observing"` });
            return `
              <article class="h-card h-card--stack">
                <div class="h-card__head">
                  <span class="h-id">${esc(s.id)}</span>
                  <h3 class="h-card__title">${esc(s.title)}</h3>
                  <span class="h-badge ${confCls(s.confidence)}">×${s.evidence_count}</span>
                </div>
                <div class="h-card__tags">
                  <span class="h-badge ${stInfo.cls}">${esc(stInfo.label)}${s.promoted_issue_code ? ' · ' + esc(s.promoted_issue_code) : ''}</span>
                  <span class="h-badge">${esc(s.target_layer)}</span>
                </div>
                <p class="h-card__desc">${esc(s.action_brief)}</p>
                <div class="h-card__foot">
                  ${s.status !== 'promoted' && s.status !== 'dismissed'
                    ? `<button class="h-btn h-btn--soft h-btn--sm" data-act="loop-promote" data-id="${esc(s.id)}" data-title="${esc(s.title)}">转为需求</button>`
                    : `<span class="hc-dim">${s.promoted_issue_code ? `已关联 ${esc(s.promoted_issue_code)}` : esc(stInfo.label)}</span>`}
                  <span class="h-gap"></span>
                  ${renderMoreMenu(`sug-${s.id}`, more)}
                </div>
              </article>
            `;
          }).join('') || '<div class="h-empty"><p class="h-empty__line">当前筛选下还没有优化方向。</p></div>'}
        </div>

        <button class="h-fold" data-act="toggle-loop-runs" aria-expanded="${state.showLoopRuns ? 'true' : 'false'}">
          <i class="h-i" data-i="history" data-s="16"></i>
          <span>${state.showLoopRuns ? '收起历史测试记录' : `展开历史测试记录（共 ${runs.length} 次）`}</span>
          <i class="h-i" data-i="chev-d" data-s="16"></i>
        </button>
        ${state.showLoopRuns ? `
          <div class="h-grid h-grid--2">
            ${runs.map((r) => `
              <article class="h-card h-card--stack">
                <div class="h-card__head">
                  <span class="h-id">${esc(r.id)}</span>
                  <h3 class="h-card__title">${esc(r.sample_name)}</h3>
                  ${renderMoreMenu(`run-${r.id}`, [
                    { label: '删除此记录', danger: true, attrs: `data-act="loop-delete-run" data-id="${esc(r.id)}" data-title="${esc(r.sample_name)}"` },
                  ])}
                </div>
                <p class="h-card__desc">${esc(r.core_finding)}</p>
              </article>
            `).join('')}
          </div>
        ` : ''}
      `;
    }

    /* ─────────── 二级页 2：健康体检与后台服务 ─────────── */
    function renderHealthView(health, ops) {
      const subhead = `
        <div class="h-subhead">
          <button class="h-ibtn" data-open-view="home" aria-label="返回" data-tip="返回"><i class="h-i" data-i="arrow-l" data-s="18"></i></button>
          <h2 class="h-subhead__title">${state.healthSub === 'check' ? '健康体检' : '后台服务与脚本'}</h2>
          <span class="h-subhead__desc">${state.healthSub === 'check' ? `${health.score} / 100 分` : `${ops.services.length} 项服务 · ${ops.scripts.length} 个脚本`}</span>
          <div class="h-subhead__acts">
            ${state.healthSub === 'check'
              ? `<button class="h-btn h-btn--soft h-btn--sm" data-act="chat-health" data-tip="带着异常项开启新对话分析">开对话分析</button>
                 <button class="h-btn h-btn--ink h-btn--sm" data-act="run-health" data-tip="立即重新跑 12 项体检并保存走势点"><i class="h-i" data-i="pulse" data-s="14"></i>重新体检</button>`
              : ''
            }
          </div>
        </div>
      `;

      const toolbar = `
        <div class="h-toolbar">
          <div class="h-seg h-seg--sm" role="tablist">
            <button class="${state.healthSub === 'check' ? 'is-on' : ''}" data-sub="health:check">健康体检 <em>${health.score}</em></button>
            <button class="${state.healthSub === 'ops' ? 'is-on' : ''}" data-sub="health:ops">后台服务与脚本 <em>${ops.services.length}</em></button>
          </div>
        </div>
      `;

      if (state.healthSub === 'check') {
        const attentionItems = (health.items || []).filter((x) => x.status === 'WARN' || x.status === 'FAIL');
        const passedItems = (health.items || []).filter((x) => x.status === 'PASS');
        const skippedItems = (health.items || []).filter((x) => x.status === 'SKIP');
        const skipCount = Number(health.counts?.skip ?? skippedItems.length);

        return `
          ${subhead}
          ${toolbar}
          <div class="h-grid h-grid--2">
            <article class="h-card h-card--stack">
              <div class="h-card__head hc-score">
                <h3 class="h-card__title">综合得分 ${health.score} / 100</h3>
                <span class="h-badge ${health.score >= 85 ? 'h-badge--success' : (health.score >= 70 ? 'h-badge--warning' : 'h-badge--danger')}">通过 ${health.counts.pass} · 警告 ${health.counts.warn} · 异常 ${health.counts.fail}${skipCount ? ` · 跳过 ${skipCount}` : ''}</span>
              </div>
              <div class="hc-stack-sm">
                ${(health.dimensions || []).map((d) => `
                  <div class="hc-dim-col">
                    <div class="hc-flex-between">
                      <span class="hc-dim-sm">${esc(d.name)}</span>
                      <span class="hc-strong-sm">${d.score} 分</span>
                    </div>
                    <div class="h-bar"><i style="--v:${d.score}%;--c:${scoreColorVar(d.score)}"></i></div>
                  </div>
                `).join('')}
              </div>
            </article>
            <article class="h-card h-card--stack">
              <div class="h-card__head">
                <h3 class="h-card__title">历史走势</h3>
                <span class="hc-dim">检查于 ${esc(health.checked_at)}</span>
              </div>
              ${renderSparkline(health.history)}
            </article>
          </div>

          ${attentionItems.length ? `
            <div class="h-grid h-grid--2">
              ${attentionItems.map((it) => {
                const linked = findLinkedIssueForHealth(it);
                return `
                  <article class="h-card h-card--stack">
                    <div class="h-card__head">
                      <span class="h-id">${String(it.num).padStart(2, '0')}</span>
                      <h3 class="h-card__title">${esc(it.name)}</h3>
                      <span class="h-badge ${it.status === 'FAIL' ? 'h-badge--danger' : 'h-badge--warning'}">${it.status === 'FAIL' ? '异常' : '警告'}</span>
                    </div>
                    <div class="hc-strong-sm">${esc(it.reading)}</div>
                    <p class="h-card__desc">${esc(it.detail)}</p>
                    <div class="h-card__foot">
                      ${linked
                        ? `<button class="h-btn h-btn--soft h-btn--sm" data-act="goto-board-issue" data-issue-status="${esc(linked.status)}" data-tip="${esc(linked.title)}">已转 ${esc(linked.code)}（${esc(linked.status)}）</button>`
                        : `<button class="h-btn h-btn--ink h-btn--sm" data-act="health-to-issue" data-name="${esc(it.name)}" data-reading="${esc(it.reading)}" data-target="${esc(it.target)}">转为需求</button>`}
                    </div>
                  </article>
                `;
              }).join('')}
            </div>
          ` : `<div class="h-card"><div class="hc-ok-text">当前已启用的 ${passedItems.length} 项体检均已通过，无异常项${skippedItems.length ? `（另有 ${skippedItems.length} 项可选检查未配置，已自动跳过）` : ''}。</div></div>`}

          ${passedItems.length ? `
            <button class="h-fold" data-act="toggle-passed-health" aria-expanded="${state.showPassedHealth ? 'true' : 'false'}">
              <i class="h-i" data-i="ok-c" data-s="16"></i>
              <span>${state.showPassedHealth ? '收起已通过的检查项' : `查看已通过的 ${passedItems.length} 项检查`}</span>
              <i class="h-i" data-i="chev-d" data-s="16"></i>
            </button>
            ${state.showPassedHealth ? `
              <div class="hc-grid-3">
                ${passedItems.map((it) => `
                  <div class="h-block hc-stack-sm">
                    <div class="hc-flex-between">
                      <span class="hc-strong-sm">${String(it.num).padStart(2, '0')}. ${esc(it.name)}</span>
                      <span class="h-badge h-badge--success">通过</span>
                    </div>
                    <div class="hc-dim">${esc(it.reading)}</div>
                  </div>
                `).join('')}
              </div>
            ` : ''}
          ` : ''}

          ${skippedItems.length ? `
            <button class="h-fold" data-act="toggle-skipped-health" aria-expanded="${state.showSkippedHealth ? 'true' : 'false'}">
              <i class="h-i" data-i="info" data-s="16"></i>
              <span>${state.showSkippedHealth ? '收起未配置的可选检查项' : `查看未配置 / 不适用的 ${skippedItems.length} 项可选检查`}</span>
              <i class="h-i" data-i="chev-d" data-s="16"></i>
            </button>
            ${state.showSkippedHealth ? `
              <div class="hc-grid-3">
                ${skippedItems.map((it) => `
                  <div class="h-block hc-stack-sm">
                    <div class="hc-flex-between">
                      <span class="hc-strong-sm">${String(it.num).padStart(2, '0')}. ${esc(it.name)}</span>
                      <span class="h-badge">未配置</span>
                    </div>
                    <div class="hc-dim">${esc(it.reading)}</div>
                    <div class="hc-dim">${esc(it.detail)}</div>
                  </div>
                `).join('')}
              </div>
            ` : ''}
          ` : ''}
        `;
      }

      // 后台服务与脚本子页
      return `
        ${subhead}
        ${toolbar}
        <article class="h-card h-card--stack">
          <div class="h-card__head">
            <h3 class="h-card__title">守护进程与定时任务</h3>
            <span class="h-count">${ops.services.length}</span>
          </div>
          <div class="h-grid h-grid--2">
            ${(ops.services || []).map((sv) => {
              const cls = sv.status === 'running' ? 'h-badge--success' : (sv.status === 'error' ? 'h-badge--danger' : '');
              const labelText = sv.status === 'running' ? `运行中 PID ${sv.pid}` : (sv.status === 'error' ? `异常码 ${sv.exit_code}` : '待命');
              const more = [{ label: '重启服务', danger: true, attrs: `data-act="svc-restart" data-label="${esc(sv.label)}"` }];
              if (sv.status === 'error') more.unshift({ label: '开对话排障', attrs: `data-act="svc-debug" data-label="${esc(sv.label)}"` });
              return `
                <div class="h-block hc-stack-sm">
                  <div class="hc-flex-between">
                    <span class="hc-strong-sm hc-ellipsis">${esc(sv.label)}</span>
                    <span class="h-badge ${cls}">${esc(labelText)}</span>
                  </div>
                  <div class="hc-dim">${esc(sv.schedule)} · 日志 ${esc(sv.log_mtime)}</div>
                  <div class="h-card__foot">
                    <button class="h-btn h-btn--soft h-btn--sm" data-act="svc-logs" data-label="${esc(sv.label)}">看日志</button>
                    <span class="h-gap"></span>
                    ${renderMoreMenu(`svc-${sv.label}`, more)}
                  </div>
                </div>
              `;
            }).join('')}
          </div>
        </article>

        <article class="h-card h-card--stack">
          <div class="h-card__head">
            <h3 class="h-card__title">按需运维脚本</h3>
            <span class="h-count">${ops.scripts.length}</span>
          </div>
          <div class="h-grid h-grid--2">
            ${(ops.scripts || []).map((sc) => `
              <div class="h-block hc-stack-sm">
                <div class="hc-flex-between">
                  <span class="hc-strong-sm">${esc(sc.name)}</span>
                  <span class="h-badge ${sc.readonly ? 'h-badge--success' : 'h-badge--warning'}">${sc.readonly ? '只读' : '需确认'}</span>
                </div>
                <div class="hc-sub-text">${esc(sc.desc)}</div>
                <div class="h-card__foot">
                  <button class="h-btn ${sc.readonly ? 'h-btn--soft' : 'h-btn--danger'} h-btn--sm" data-act="run-script" data-id="${esc(sc.id)}" data-readonly="${sc.readonly ? '1' : '0'}" data-name="${esc(sc.name)}">${sc.readonly ? '运行' : '确认运行'}</button>
                  <span class="h-gap"></span>
                  ${renderMoreMenu(`sc-${sc.id}`, [
                    { label: '查看与编辑源码', attrs: `data-act="preview-file" data-path="${esc(sc.path)}"` },
                  ])}
                </div>
              </div>
            `).join('')}
          </div>
        </article>
      `;
    }

    /* ─────────── 二级页 3：规则文档 + 独立 Skill 管理 ─────────── */
    function renderFilesView(modules) {
      const subhead = `
        <div class="h-subhead">
          <button class="h-ibtn" data-open-view="home" aria-label="返回" data-tip="返回"><i class="h-i" data-i="arrow-l" data-s="18"></i></button>
          <h2 class="h-subhead__title">${state.filesSub === 'docs' ? '规则与记忆文档' : 'Skill 管理'}</h2>
          <span class="h-subhead__desc">${state.filesSub === 'docs' ? '点「查看原文」支持排版预览与原地编辑' : `共 ${modules.summary.skills} 个技能`}</span>
          <div class="h-subhead__acts">
            ${state.filesSub === 'skills' ? `
              <button class="h-btn h-btn--soft h-btn--sm" data-act="skills-chat-audit" data-tip="带着当前 Skill 洞察开新对话做整理与精简">开对话治理</button>
              <button class="h-btn h-btn--soft h-btn--sm" data-act="skills-refresh" data-tip="重新扫描技能目录与本机调用日志"><i class="h-i" data-i="sync" data-s="14"></i>刷新</button>
            ` : ''}
          </div>
        </div>
      `;

      const toolbar = `
        <div class="h-toolbar">
          <div class="h-seg h-seg--sm" role="tablist">
            <button class="${state.filesSub === 'docs' ? 'is-on' : ''}" data-sub="files:docs">核心文档</button>
            <button class="${state.filesSub === 'skills' ? 'is-on' : ''}" data-sub="files:skills">Skill 管理 <em>${modules.summary.skills}</em></button>
          </div>
          ${state.filesSub === 'skills' ? `
            <div class="h-chips" role="group" aria-label="调用统计周期">
              <button class="h-chip ${state.skillsDays === 7 ? 'is-on' : ''}" data-sk-days="7">近 7 天</button>
              <button class="h-chip ${state.skillsDays === 30 ? 'is-on' : ''}" data-sk-days="30">近 30 天</button>
              <button class="h-chip ${state.skillsDays === 0 ? 'is-on' : ''}" data-sk-days="0">全部</button>
            </div>
          ` : ''}
        </div>
      `;

      if (state.filesSub === 'docs') {
        const scopeMap = { all: '全部', docs: '文档', memory: '记忆', sessions: '对话' };
        const searchCard = `
          <article class="h-card h-card--stack">
            <div class="h-card__head">
              <i class="h-i" data-i="search" data-s="16"></i>
              <h3 class="h-card__title">本地全文秒搜</h3>
              <span class="hc-dim" id="hc-local-search-meta">${esc(buildLocalSearchMeta())}</span>
              <span class="h-gap"></span>
              <button type="button" class="h-btn h-btn--soft h-btn--sm" data-act="local-search-reindex" data-tip="按 mtime_ns 增量刷新工作区与会话索引"><i class="h-i" data-i="sync" data-s="14"></i>增量刷新</button>
            </div>
            <div class="h-toolbar">
              <label class="h-search">
                <i class="h-i" data-i="search" data-s="16"></i>
                <input class="h-input" id="hc-local-search" type="search" placeholder="秒搜工作区文档、角色记忆与历史会话摘要（0 Token）…" value="${esc(state.localSearchQuery)}" />
              </label>
              <div class="h-chips" role="group" aria-label="本地检索范围">
                ${['all', 'docs', 'memory', 'sessions'].map((sc) => `
                  <button type="button" class="h-chip ${state.localSearchScope === sc ? 'is-on' : ''}" data-local-scope="${sc}">${scopeMap[sc]}</button>
                `).join('')}
              </div>
            </div>
            <div id="hc-local-search-results">${buildLocalSearchResultsHtml()}</div>
          </article>
        `;
        return `
          ${subhead}
          ${toolbar}
          ${searchCard}
          ${(modules.layers || []).map((layer) => `
            <article class="h-card h-card--stack">
              <div class="h-card__head">
                <span class="h-id">${esc(layer.num)}</span>
                <h3 class="h-card__title">${esc(layer.title)}</h3>
                <span class="hc-dim">${esc(layer.subtitle)}</span>
              </div>
              <div class="h-grid h-grid--2">
                ${layer.items.map((it, idx) => {
                  const barColor = it.pct >= 85 ? 'var(--danger)' : (it.pct >= 65 ? 'var(--warning)' : 'var(--success)');
                  const more = [];
                  if (it.limit_kb && it.pct >= 65) {
                    more.push({ label: '开对话瘦身', danger: true, attrs: `data-act="slim-file" data-name="${esc(it.name)}" data-path="${esc(it.path)}"` });
                  }
                  return `
                    <div class="h-block hc-stack-sm">
                      <div class="hc-flex-between">
                        <span class="hc-strong-sm">${esc(it.name)}</span>
                        <span class="hc-dim">${it.size_kb ? `${it.size_kb} KB` : esc(it.updated_at)}</span>
                      </div>
                      <div class="hc-sub-text">${esc(it.desc)}</div>
                      ${it.limit_kb ? `<div class="h-bar"><i style="--v:${it.pct}%;--c:${barColor}"></i></div>` : ''}
                      <div class="h-card__foot">
                        ${it.can_preview
                          ? `<button class="h-btn h-btn--soft h-btn--sm" data-act="preview-file" data-path="${esc(it.path)}">查看原文</button>`
                          : '<span class="hc-dim">目录项</span>'}
                        <span class="h-gap"></span>
                        ${renderMoreMenu(`file-${layer.id}-${idx}`, more)}
                      </div>
                    </div>
                  `;
                }).join('')}
              </div>
            </article>
          `).join('')}
        `;
      }

      // 独立 Skill 管理标签页
      const sd = state.skillsData;
      if (state.skillsLoading && !sd) {
        return `${subhead}${toolbar}<div class="h-empty"><div class="h-wait"><canvas class="h-knot" data-state="think"></canvas><span>正在扫描全部技能说明与真实调用日志…</span></div></div>`;
      }
      if (!sd || !sd.ok) {
        return `${subhead}${toolbar}<div class="h-empty"><p class="h-empty__line">尚未加载 Skill 数据，点右上角「刷新」即可扫描。</p></div>`;
      }

      const sum = sd.summary || {};
      const rangeLbl = state.skillsDays > 0 ? `近 ${state.skillsDays} 天` : '全部历史';
      const topList = sd.top_called || [];
      const maxCalls = Math.max(1, ...topList.map((t) => t.calls || 0));

      const q = state.skillQuery.trim().toLowerCase();
      let list = (sd.skills || []).filter((s) => {
        if (state.skillsFilter === 'called' && !(s.calls > 0)) return false;
        if (state.skillsFilter === 'duplicated' && s.deploy_status !== 'duplicated') return false;
        if (state.skillsFilter === 'shared' && s.deploy_status !== 'shared') return false;
        if (state.skillsFilter === 'heavy' && !s.is_heavy) return false;
        if (state.skillsFilter === 'optimize' && !s.needs_optimize) return false;
        if (q && !s.name.toLowerCase().includes(q) && !(s.description || '').toLowerCase().includes(q) && !(s.advice || '').toLowerCase().includes(q)) return false;
        return true;
      });
      list = list.slice();
      if (state.skillsSort === 'size') list.sort((a, b) => b.size_kb - a.size_kb);
      else if (state.skillsSort === 'name') list.sort((a, b) => a.name.localeCompare(b.name));
      else list.sort((a, b) => (b.calls - a.calls) || (b.last_called_ts - a.last_called_ts) || a.name.localeCompare(b.name));

      const brokenList = state.skillsFilter === 'optimize' ? (sd.broken_links || []) : [];
      const clusters = sd.optimize_clusters || {};
      const cClean = clusters.cleanable || [];
      const cRoles = clusters.role_assign || [];
      const cMerge = clusters.scene_merge || [];
      const cHeavyLow = clusters.heavy_low || [];
      const cStaleOld = clusters.stale_old || [];

      const insightDot = (tone) => {
        if (tone === 'ok') return 'h-dot--on';
        if (tone === 'warn') return 'h-dot--warn';
        if (tone === 'fail') return 'h-dot--bad';
        if (tone === 'blue') return 'h-dot--info';
        return '';
      };

      const renderOptimizeClusters = () => `
        <article class="h-card h-card--stack">
          <div class="hc-cluster-head">
            <div class="hc-stack-sm hc-flex-1">
              <div class="hc-cluster-title">
                <span>1. 可直接清理</span>
                <span class="h-badge h-badge--danger">${cClean.length} 项</span>
              </div>
              <div class="hc-dim">失效快捷方式与重复安装的冗余副本；清理后实体文件会安全移入回收站，随时可找回</div>
            </div>
            ${cClean.length ? `<button class="h-btn h-btn--ink h-btn--sm" data-act="skills-cleanup-all">一键清理 (${cClean.length})</button>` : ''}
          </div>
          ${cClean.length ? `
            <div class="h-grid h-grid--2">
              ${cClean.map((it) => `
                <div class="h-block hc-stack-sm">
                  <div class="hc-flex-between">
                    <span class="hc-strong-sm">${esc(it.name)}</span>
                    <span class="h-badge ${it.kind === 'broken' ? 'h-badge--danger' : 'h-badge--warning'}">${it.kind === 'broken' ? '失效快捷方式' : '重复副本'}</span>
                  </div>
                  <div class="hc-sub-text">${esc(it.reason)}</div>
                  <div class="hc-dim hc-break-all">${esc(it.source)} · ${esc(it.dir_path)}</div>
                  <div class="h-card__foot">
                    <button class="h-btn h-btn--danger h-btn--sm" data-act="skill-remove-one" data-sname="${esc(it.name)}" data-dir="${esc(it.dir_path)}" data-all="0">移出此项</button>
                  </div>
                </div>
              `).join('')}
            </div>
          ` : '<div class="hc-ok-text">当前没有需要直接清理的失效或冗余项。</div>'}
        </article>

        <article class="h-card h-card--stack">
          <div class="hc-cluster-head">
            <div class="hc-stack-sm hc-flex-1">
              <div class="hc-cluster-title">
                <span>2. 可收归到已有角色</span>
                <span class="h-badge h-badge--info">${cRoles.length} 个角色</span>
              </div>
              <div class="hc-dim">散落在全局目录里的技能，按本机现役角色归属聚类，收归后可减轻全局技能索引</div>
            </div>
          </div>
          ${cRoles.length ? `
            <div class="h-grid h-grid--2">
              ${cRoles.map((rg) => `
                <div class="h-block hc-stack-sm">
                  <div class="hc-flex-between">
                    <span class="hc-strong-sm">归入「${esc(rg.role)}」</span>
                    <span class="h-badge h-badge--info">${rg.count} 个技能</span>
                  </div>
                  <div class="hc-sub-text">${esc(rg.advice)}</div>
                  <div class="hc-flex-row">
                    ${rg.skills.map((x) => `<button class="hc-cluster-chip" data-act="preview-file" data-path="${esc(x.primary_path)}">${esc(x.name)}<small>${x.size_kb}K</small></button>`).join('')}
                  </div>
                  <div class="h-card__foot">
                    <button class="h-btn h-btn--soft h-btn--sm" data-act="skill-chat-role-group" data-role="${esc(rg.role)}" data-names="${esc(rg.skills.map((x) => x.name).join(','))}">开对话归入该角色</button>
                  </div>
                </div>
              `).join('')}
            </div>
          ` : '<div class="hc-dim-sm">暂无待归入角色的全局技能。</div>'}
        </article>

        <article class="h-card h-card--stack">
          <div class="hc-cluster-head">
            <div class="hc-stack-sm hc-flex-1">
              <div class="hc-cluster-title">
                <span>3. 工作流聚类 / 可聚成专属角色</span>
                <span class="h-badge h-badge--warning">${cMerge.length} 组工作流</span>
              </div>
              <div class="hc-dim">与「角色管理 · 工作流发现」共用同一套跨端聚类引擎，识别高频协同或同族技能组，建议合并留强或聚成专属专家角色</div>
            </div>
          </div>
          ${cMerge.length ? `
            <div class="h-grid h-grid--2">
              ${cMerge.map((mg) => `
                <div class="h-block hc-stack-sm">
                  <div class="hc-flex-between">
                    <span class="hc-strong-sm">${esc(mg.title)}</span>
                    <span class="h-badge h-badge--warning">${mg.count} 个${mg.sessions_count ? ` · ${mg.sessions_count} 场` : ` · ${mg.total_kb} KB`}</span>
                  </div>
                  <div class="hc-sub-text">${esc(mg.advice)}</div>
                  <div class="hc-flex-row">
                    ${mg.skills.map((x) => `<button class="hc-cluster-chip" data-act="preview-file" data-path="${esc(x.primary_path)}">${esc(x.name)}<small>${x.calls}次</small></button>`).join('')}
                  </div>
                  <div class="h-card__foot">
                    <button class="h-btn h-btn--soft h-btn--sm" data-act="skill-chat-merge-group" data-title="${esc(mg.title)}" data-names="${esc(mg.skills.map((x) => x.name).join(','))}">开对话合并精简</button>
                    <button class="h-btn h-btn--ghost h-btn--sm" data-act="skill-chat-role-create" data-title="${esc(mg.title)}" data-names="${esc(mg.skills.map((x) => x.name).join(','))}">按此组建角色</button>
                  </div>
                </div>
              `).join('')}
            </div>
          ` : '<div class="hc-dim-sm">未发现可角色化或明显重叠的技能工作流组。</div>'}
        </article>

        <article class="h-card h-card--stack">
          <div class="hc-cluster-head">
            <div class="hc-stack-sm hc-flex-1">
              <div class="hc-cluster-title">
                <span>4. 大体积但低频使用</span>
                <span class="h-badge h-badge--warning">${cHeavyLow.length} 个</span>
              </div>
              <div class="hc-dim">正文 ≥ 12 KB 且在所选周期内调用 ≤ 1 次：占位大、用得少，适合瘦身或移出</div>
            </div>
            ${cHeavyLow.length ? `<button class="h-btn h-btn--soft h-btn--sm" data-act="skill-chat-batch" data-kind="大体积低频技能" data-names="${esc(cHeavyLow.slice(0, 15).map((x) => `${x.name}(${x.size_kb}KB/${x.calls}次)`).join('、'))}">开对话批量评估</button>` : ''}
          </div>
          ${cHeavyLow.length ? `
            <div class="h-grid h-grid--2">
              ${cHeavyLow.slice(0, 16).map((x) => `
                <div class="h-block hc-stack-sm">
                  <div class="hc-flex-between">
                    <span class="hc-strong-sm">${esc(x.name)}</span>
                    <span class="h-badge h-badge--warning">${x.size_kb} KB · 调用 ${x.calls} 次</span>
                  </div>
                  <div class="hc-dim hc-ellipsis">${esc(x.description)}</div>
                  <div class="h-card__foot">
                    <button class="h-btn h-btn--soft h-btn--sm" data-act="preview-file" data-path="${esc(x.primary_path)}">查看与编辑</button>
                    <span class="h-gap"></span>
                    ${renderMoreMenu(`hl-${x.name}`, [
                      { label: '开对话精简', attrs: `data-act="skill-chat" data-sname="${esc(x.name)}" data-path="${esc(x.primary_path)}"` },
                      { label: '移出当前系统', danger: true, attrs: `data-act="skill-remove-one" data-sname="${esc(x.name)}" data-dir="${esc(x.primary_dir)}" data-all="1"` },
                    ])}
                  </div>
                </div>
              `).join('')}
            </div>
          ` : '<div class="hc-dim-sm">暂无大体积低频技能。</div>'}
        </article>

        <article class="h-card h-card--stack">
          <div class="hc-cluster-head">
            <div class="hc-stack-sm hc-flex-1">
              <div class="hc-cluster-title">
                <span>5. 极早期安装且长久未用</span>
                <span class="h-badge">${cStaleOld.length} 个</span>
              </div>
              <div class="hc-dim">超过 90 天未更新且近期调用为 0 次的老技能，可在更多菜单里移出</div>
            </div>
            ${cStaleOld.length ? `<button class="h-btn h-btn--soft h-btn--sm" data-act="skill-chat-batch" data-kind="超过90天未用的早期技能" data-names="${esc(cStaleOld.slice(0, 18).map((x) => `${x.name}(${x.updated_date})`).join('、'))}">开对话批量淘汰</button>` : ''}
          </div>
          ${cStaleOld.length ? `
            <div class="h-grid h-grid--2">
              ${cStaleOld.slice(0, 18).map((x) => `
                <div class="h-block hc-stack-sm">
                  <div class="hc-flex-between">
                    <span class="hc-strong-sm">${esc(x.name)}</span>
                    <span class="h-badge">${esc(x.updated_date)} · ${x.age_days}天前</span>
                  </div>
                  <div class="hc-dim hc-ellipsis">${esc(x.description)}</div>
                  <div class="h-card__foot">
                    <button class="h-btn h-btn--soft h-btn--sm" data-act="preview-file" data-path="${esc(x.primary_path)}">查看与编辑</button>
                    <span class="h-gap"></span>
                    ${renderMoreMenu(`st-${x.name}`, [
                      { label: '查看多端安装路径', attrs: `data-act="skill-paths" data-sname="${esc(x.name)}"` },
                      { label: '移出当前系统', danger: true, attrs: `data-act="skill-remove-one" data-sname="${esc(x.name)}" data-dir="${esc(x.primary_dir)}" data-all="1"` },
                    ])}
                  </div>
                </div>
              `).join('')}
            </div>
          ` : '<div class="hc-dim-sm">暂无超过 90 天未用的早期技能。</div>'}
        </article>
      `;

      return `
        ${subhead}
        ${toolbar}
        <section class="hc-grid-4">
          <div class="h-card h-card--stack">
            <div class="h-kpi__label">已安装技能</div>
            <div class="h-kpi__num">${sum.total || 0}</div>
            <div class="h-kpi__note">跨端共用 ${sum.shared || 0} 个</div>
          </div>
          <div class="h-card h-card--stack">
            <div class="h-kpi__label">${rangeLbl}真实调用</div>
            <div class="h-kpi__num">${sum.total_calls || 0}<small>次</small></div>
            <div class="h-kpi__note">活跃 ${sum.active || 0} 个 · ${sum.scanned_sessions || 0} 场会话</div>
          </div>
          <div class="h-card h-card--stack">
            <div class="h-kpi__label">大体积技能 (≥12KB)</div>
            <div class="h-kpi__num">${sum.heavy || 0}</div>
            <div class="h-kpi__note">占较多上下文窗口</div>
          </div>
          <div class="h-card h-card--stack">
            <div class="h-kpi__label">可优化建议</div>
            <div class="h-kpi__num">${sum.optimize || ((sum.duplicated || 0) + (sum.broken || 0))}</div>
            <div class="h-kpi__note">重复 ${sum.duplicated || 0} · 失效 ${sum.broken || 0}</div>
          </div>
        </section>

        <div class="h-grid h-grid--2">
          <article class="h-card h-card--stack">
            <div class="h-card__head">
              <h3 class="h-card__title">Skill 洞察</h3>
              <span class="hc-dim">点击定位到下方筛选</span>
            </div>
            <div class="hc-stack-sm">
              ${(sd.insights || []).map((ins) => `
                <button class="hc-sk-insight-item" data-sk-filter="${esc(ins.filter || 'all')}" data-sk-jump-list="1">
                  <div class="hc-sk-insight-top"><span class="h-dot ${insightDot(ins.tone)}"></span><span>${esc(ins.title)}</span></div>
                  <div class="hc-dim">${esc(ins.detail)}</div>
                </button>
              `).join('')}
            </div>
          </article>

          <article class="h-card h-card--stack">
            <div class="h-card__head">
              <h3 class="h-card__title">${rangeLbl}高频调用排行</h3>
              <span class="hc-dim">按读取 SKILL.md 计数</span>
            </div>
            <div class="hc-stack-sm">
              ${topList.length ? topList.map((t) => {
                const target = (sd.skills || []).find((x) => x.name === t.name);
                const pct = Math.max(8, Math.round((t.calls * 100) / maxCalls));
                return `
                  <button class="hc-sk-top-row" ${target ? `data-act="preview-file" data-path="${esc(target.primary_path)}"` : ''} data-tip="点击查看与编辑该技能正文">
                    <div class="hc-sk-top-meta">
                      <span class="hc-sk-top-name">${esc(t.name)}</span>
                      <span class="hc-sk-top-num">${t.calls} 次 · ${t.session_count} 场 · ${esc(t.last_called_at)}</span>
                    </div>
                    <div class="h-bar"><i style="--v:${pct}%"></i></div>
                  </button>
                `;
              }).join('') : '<div class="hc-dim-sm">当前时间范围内暂无真实调用记录，可切到「全部」查看。</div>'}
            </div>
          </article>
        </div>

        <article class="h-card h-card--stack" id="hc-sk-list-anchor">
          <div class="h-toolbar">
            <label class="h-search">
              <i class="h-i" data-i="search" data-s="16"></i>
              <input class="h-input" id="hc-skill-search" type="search" placeholder="搜索技能名称、用途或优化建议（共 ${list.length + brokenList.length} 项）…" value="${esc(state.skillQuery)}" aria-label="搜索技能" />
            </label>
            <div class="h-seg h-seg--sm" role="group" aria-label="排序方式">
              <button class="${state.skillsSort === 'calls' ? 'is-on' : ''}" data-sk-sort="calls">按调用</button>
              <button class="${state.skillsSort === 'size' ? 'is-on' : ''}" data-sk-sort="size">按体积</button>
              <button class="${state.skillsSort === 'name' ? 'is-on' : ''}" data-sk-sort="name">按名称</button>
            </div>
          </div>
          <div class="h-chips">
            ${[
              ['all', '全部', sum.total || 0, '查看本机全部已安装技能'],
              ['called', '有调用记录', sum.active || 0, '在所选时间范围内有真实读取记录的技能'],
              ['duplicated', '重复安装', sum.duplicated || 0, '在多个目录各存了一份独立文件'],
              ['shared', '跨端共用', sum.shared || 0, '多个目录通过快捷方式共用同一份源文件'],
              ['heavy', '大体积', sum.heavy || 0, '正文 ≥12 KB，触发时会占较多上下文窗口'],
              ['optimize', '优化建议', sum.optimize || 0, '自动筛出的重复安装、大体积与失效快捷方式'],
            ].map(([k, lbl, cnt, tip]) => `<button class="h-chip ${state.skillsFilter === k ? 'is-on' : ''}" data-sk-filter="${k}" data-tip="${esc(tip)}">${lbl} <em>${cnt}</em></button>`).join('')}
          </div>
        </article>

        ${state.skillsFilter === 'optimize' ? renderOptimizeClusters() : `
          <div class="h-grid h-grid--2">
            ${list.slice(0, 60).map((s) => {
              const depCls = s.deploy_status === 'duplicated' ? 'h-badge--warning' : (s.deploy_status === 'shared' ? 'h-badge--success' : '');
              const more = [
                { label: '查看多端安装路径', attrs: `data-act="skill-paths" data-sname="${esc(s.name)}"` },
                { label: '开对话优化此技能', attrs: `data-act="skill-chat" data-sname="${esc(s.name)}" data-path="${esc(s.primary_path)}"` },
                { label: '移出当前系统', danger: true, attrs: `data-act="skill-remove-one" data-sname="${esc(s.name)}" data-dir="${esc(s.primary_dir)}" data-all="1"` },
              ];
              return `
                <article class="h-card h-card--stack">
                  <div class="h-card__head">
                    <h3 class="h-card__title">${esc(s.name)}</h3>
                    ${s.calls > 0
                      ? `<span class="h-badge h-badge--info">调用 ${s.calls} 次</span>`
                      : `<span class="h-badge">暂无调用</span>`}
                  </div>
                  <p class="hc-sk-desc" data-tip="${esc(s.description)}">${esc(s.description)}</p>
                  ${s.advice && (state.skillsFilter === 'duplicated' || state.skillsFilter === 'heavy')
                    ? `<div class="hc-sk-advice"><strong>优化建议：</strong>${esc(s.advice)}</div>`
                    : ''}
                  <div class="h-card__tags">
                    <span class="h-badge ${depCls}">${esc(s.deploy_label)}</span>
                    <span class="h-badge ${s.is_heavy ? 'h-badge--warning' : ''}">${s.size_kb} KB</span>
                    ${s.last_called_at ? `<span class="hc-dim">最近 ${esc(s.last_called_at)}</span>` : ''}
                  </div>
                  <div class="h-card__foot">
                    <button class="h-btn h-btn--soft h-btn--sm" data-act="preview-file" data-path="${esc(s.primary_path)}">查看与编辑</button>
                    <span class="h-gap"></span>
                    ${renderMoreMenu(`sk-${s.name}`, more)}
                  </div>
                </article>
              `;
            }).join('') || '<div class="h-empty"><p class="h-empty__line">当前筛选条件下没有匹配的技能。</p></div>'}
          </div>
          ${list.length > 60 ? `<div class="hc-dim hc-center">当前展示前 60 个，共 ${list.length} 个匹配项，可通过上方搜索精准定位。</div>` : ''}
        `}
      `;
    }

    /* ─────────── 二级页 4：迭代看板与灵感池 ─────────── */
    function renderBoardView(board) {
      const subhead = `
        <div class="h-subhead">
          <button class="h-ibtn" data-open-view="home" aria-label="返回" data-tip="返回"><i class="h-i" data-i="arrow-l" data-s="18"></i></button>
          <h2 class="h-subhead__title">${state.boardSub === 'issues' ? '迭代需求' : '灵感池'}</h2>
          <span class="h-subhead__desc">共 ${state.boardSub === 'issues' ? board.counts.total : board.counts.ideas} 条</span>
          <div class="h-subhead__acts">
            ${state.boardSub === 'issues'
              ? `<button class="h-btn h-btn--ghost h-btn--sm" data-act="toggle-releases"><i class="h-i" data-i="history" data-s="14"></i>${state.showReleases ? '收起记录' : `改动记录 (${board.counts.releases})`}</button>
                 <button class="h-btn h-btn--soft h-btn--sm" data-act="pull-board"><i class="h-i" data-i="sync" data-s="14"></i>同步飞书</button>
                 <button class="h-btn h-btn--ink h-btn--sm" data-act="open-new-issue"><i class="h-i" data-i="plus" data-s="14"></i>新建需求</button>`
              : `<button class="h-btn h-btn--soft h-btn--sm" data-act="open-research">开对话调研</button>
                 <button class="h-btn h-btn--ink h-btn--sm" data-act="open-new-idea"><i class="h-i" data-i="plus" data-s="14"></i>记新灵感</button>`
            }
          </div>
        </div>
      `;

      if (state.boardSub === 'issues') {
        const statuses = ['全部', '待处理', '待新窗口实测', '已关闭'];
        const filtered = (board.issues || []).filter((it) => state.statusFilter === '全部' || it.status === state.statusFilter);
        const releasesHtml = state.showReleases
          ? `<article class="h-card h-card--stack">
              <div class="h-card__head"><h3 class="h-card__title">最近规则改动与备份记录</h3></div>
              <div class="h-timeline">
                ${(board.releases || []).map((r) => `
                  <div class="h-tl">
                    <span class="h-dot h-dot--on"></span>
                    <div>
                      <div class="h-tl__time">${esc(r.date)} · ${esc(r.status)}</div>
                      <div class="h-tl__title">${esc(r.version)}</div>
                      <div class="h-tl__body">${esc(r.summary)}</div>
                    </div>
                  </div>
                `).join('')}
              </div>
            </article>`
          : '';

        return `
          ${subhead}
          <div class="h-toolbar">
            <div class="h-seg h-seg--sm" role="tablist">
              <button class="is-on" data-sub="board:issues">迭代需求 <em>${board.counts.total}</em></button>
              <button data-sub="board:ideas">灵感池 <em>${board.counts.ideas}</em></button>
            </div>
            <div class="h-chips">
              ${statuses.map((s) => `<button class="h-chip ${state.statusFilter === s ? 'is-on' : ''}" data-status="${esc(s)}">${esc(s)}</button>`).join('')}
            </div>
          </div>
          ${releasesHtml}
          <div class="h-grid h-grid--2">
            ${filtered.map((it) => {
              const stCls = it.status === '已关闭' ? 'h-badge--success' : (it.status === '待新窗口实测' ? 'h-badge--info' : 'h-badge--warning');
              const primaryBtn = it.status === '待新窗口实测'
                ? `<button class="h-btn h-btn--soft h-btn--sm" data-act="close-issue" data-rid="${esc(it.record_id)}" data-code="${esc(it.code)}">通过并关闭</button>`
                : `<button class="h-btn h-btn--soft h-btn--sm" data-act="chat-issue" data-code="${esc(it.code)}">开对话处理</button>`;
              const more = [];
              if (it.status === '待新窗口实测') more.push({ label: '开对话处理', attrs: `data-act="chat-issue" data-code="${esc(it.code)}"` });
              if (it.status === '待处理') more.push({ label: '移至待测', attrs: `data-act="test-issue" data-rid="${esc(it.record_id)}" data-code="${esc(it.code)}"` });
              return `
                <article class="h-card h-card--stack">
                  <div class="h-card__head">
                    <span class="h-id">${esc(it.code)}</span>
                    <h3 class="h-card__title">${esc(it.title)}</h3>
                    <span class="h-badge ${stCls}">${esc(it.status)}</span>
                  </div>
                  <div class="h-card__tags">
                    <span class="h-badge">${esc(it.category)}</span>
                    <span class="h-badge">${esc(it.severity)}</span>
                  </div>
                  ${it.detail ? `<p class="h-card__desc">${esc(it.detail)}</p>` : ''}
                  <div class="h-card__foot">
                    ${primaryBtn}
                    <span class="h-gap"></span>
                    ${renderMoreMenu(`iss-${it.code}`, more)}
                  </div>
                </article>
              `;
            }).join('') || (
              !board.sync_configured && !(board.issues || []).length
                ? `<div class="h-empty" style="max-width:460px;margin:28px auto;align-items:flex-start;text-align:left;padding:18px 20px;border-radius:14px;border:1px solid var(--line);background:var(--surface);">
                    <div style="font-size:13.5px;font-weight:600;color:var(--ink);margin-bottom:6px;">尚未接入飞书双轨看板（可选高级联动）</div>
                    <p class="h-empty__line" style="margin:0 0 8px;line-height:1.6;">这里支持打通飞书多维表格，用来集中同步和沉淀你的 Harness 迭代需求与改动记录。未接入飞书不影响其他模块正常使用。</p>
                    <p class="h-empty__line" style="margin:0;font-size:12px;opacity:.78;line-height:1.55;">如需启用：在工作区 <code>06_Agents/_机制/双轨看板/</code> 配置 <code>sync_bitable.py</code> 并完成 <code>lark-cli auth login</code>，再点右上角「同步飞书」即可。</p>
                  </div>`
                : '<div class="h-empty"><p class="h-empty__line">当前筛选下没有需求记录。</p></div>'
            )}
          </div>
        `;
      }

      // 灵感池子页
      const filters = ['全部', '待评估', '已转Issue'];
      const list = (board.ideas || []).filter((id) => state.ideaFilter === '全部' || id.status === state.ideaFilter);
      return `
        ${subhead}
        <div class="h-toolbar">
          <div class="h-seg h-seg--sm" role="tablist">
            <button data-sub="board:issues">迭代需求 <em>${board.counts.total}</em></button>
            <button class="is-on" data-sub="board:ideas">灵感池 <em>${board.counts.ideas}</em></button>
          </div>
          <div class="h-chips">
            ${filters.map((f) => `<button class="h-chip ${state.ideaFilter === f ? 'is-on' : ''}" data-idea-filter="${esc(f)}">${esc(f)}</button>`).join('')}
          </div>
        </div>
        <div class="h-grid h-grid--2">
          ${list.map((it) => {
            const more = [{ label: '开对话讨论', attrs: `data-act="chat-idea" data-title="${esc(it.title)}" data-mech="${esc(it.mechanism)}"` }];
            if (it.record_id) more.push({ label: '删除', danger: true, attrs: `data-act="delete-idea" data-rid="${esc(it.record_id)}" data-code="${esc(it.code)}" data-title="${esc(it.title)}"` });
            return `
              <article class="h-card h-card--stack">
                <div class="h-card__head">
                  <span class="h-id">${esc(it.code)}</span>
                  <h3 class="h-card__title">${esc(it.title)}</h3>
                  <span class="h-badge ${it.status === '已转Issue' ? 'h-badge--success' : 'h-badge--info'}">${esc(it.status)}</span>
                </div>
                <p class="h-card__desc">${esc(it.mechanism)}</p>
                <div class="h-card__foot">
                  ${it.status !== '已转Issue'
                    ? `<button class="h-btn h-btn--soft h-btn--sm" data-act="promote-idea" data-rid="${esc(it.record_id)}" data-code="${esc(it.code)}" data-title="${esc(it.title)}" data-mech="${esc(it.mechanism)}">转为需求</button>`
                    : `<span class="hc-ok-text">已关联 ${esc(it.linked_issue)}</span>`}
                  <span class="h-gap"></span>
                  ${renderMoreMenu(`idea-${it.code}`, more)}
                </div>
              </article>
            `;
          }).join('') || '<div class="h-empty"><p class="h-empty__line">当前筛选下还没有灵感记录。</p></div>'}
        </div>
      `;
    }

    /* ─────────── 全部弹窗渲染（限定在面板内） ─────────── */
    function renderModal() {
      const m = state.modal;
      if (!m) return '';
      const scrimCls = standalone ? 'h-scrim h-scrim--page' : 'h-scrim';

      if (m.type === 'alerts') {
        const an = collectAnomalies();
        return `
          <div class="${scrimCls}" data-act="close-modal-bg">
            <div class="h-dialog h-glass h-glass--pop hc-dialog--wide" role="dialog" aria-label="异常与架构提醒">
              <div class="h-dialog__head">
                <div class="hc-flex-1">
                  <h3 class="h-dialog__title">待关注异常与架构提醒（${an.total}）</h3>
                  <p class="h-dialog__desc">汇总未关闭的体检异常与看板冲突，可直接转需求或开对话处理。</p>
                </div>
                ${an.total ? `<button class="h-btn h-btn--ink h-btn--sm" data-act="chat-anomalies-all">一键开对话处理</button>` : ''}
                <button class="h-ibtn h-ibtn--ghost" data-act="close-modal" aria-label="关闭"><i class="h-i" data-i="x" data-s="18"></i></button>
              </div>
              <div class="hc-stack">
                ${an.conflicts.length ? `
                  <div class="hc-dim">架构与看板提醒（${an.conflicts.length}）</div>
                  <div class="hc-stack-sm">
                    ${an.conflicts.map((c, idx) => `
                      <div class="h-block hc-flex-between">
                        <div class="hc-flex-1">
                          <div class="hc-strong-sm">[${esc(c.type)}] ${esc(c.title)}</div>
                          <div class="hc-dim">${esc(c.advice)}</div>
                        </div>
                        <button class="h-btn h-btn--soft h-btn--sm" data-act="chat-conflict-one" data-cidx="${idx}">开对话</button>
                      </div>
                    `).join('')}
                  </div>
                ` : ''}
                ${an.healthItems.length ? `
                  <div class="hc-dim">体检警告与异常（${an.healthItems.length}）</div>
                  <div class="hc-stack-sm">
                    ${an.healthItems.map((it) => `
                      <div class="h-block hc-flex-between">
                        <div class="hc-flex-1 hc-stack-sm">
                          <div class="hc-flex-row">
                            <span class="h-badge ${it.status === 'FAIL' ? 'h-badge--danger' : 'h-badge--warning'}">${it.status === 'FAIL' ? '异常' : '警告'}</span>
                            <span class="hc-strong-sm">${esc(it.name)}</span>
                          </div>
                          <div class="hc-sub-text">${esc(it.reading)}</div>
                        </div>
                        <button class="h-btn h-btn--soft h-btn--sm" data-act="health-to-issue" data-name="${esc(it.name)}" data-reading="${esc(it.reading)}" data-target="${esc(it.target)}">转为需求</button>
                      </div>
                    `).join('')}
                  </div>
                ` : ''}
                ${an.trackedHealthItems.length ? `
                  <div class="hc-dim">已转需求跟进中（${an.trackedHealthItems.length}，不计入未处理告警）</div>
                  <div class="hc-stack-sm">
                    ${an.trackedHealthItems.map((it) => `
                      <div class="h-block hc-flex-between hc-tracked-row">
                        <div class="hc-flex-1 hc-stack-sm">
                          <div class="hc-flex-row">
                            <span class="h-badge ${it.status === 'FAIL' ? 'h-badge--danger' : 'h-badge--warning'}">${it.status === 'FAIL' ? '异常' : '警告'}</span>
                            <span class="hc-strong-sm">${esc(it.name)}</span>
                          </div>
                          <div class="hc-sub-text">${esc(it.reading)}</div>
                        </div>
                        <button class="h-btn h-btn--ghost h-btn--sm" data-act="goto-board-issue" data-issue-status="${esc(it.linkedIssue.status)}" data-tip="${esc(it.linkedIssue.title)}">已转 ${esc(it.linkedIssue.code)}</button>
                      </div>
                    `).join('')}
                  </div>
                ` : ''}
                ${!an.total && !an.trackedHealthItems.length ? '<div class="hc-ok-text">当前系统一切正常，无异常或提醒项。</div>' : ''}
                ${!an.total && an.trackedHealthItems.length ? '<div class="hc-ok-text">当前无未处理提醒，上述异常均已转入看板跟进。</div>' : ''}
              </div>
            </div>
          </div>
        `;
      }

      if (m.type === 'confirm') {
        return `
          <div class="${scrimCls}" data-act="close-modal-bg">
            <div class="h-dialog h-glass h-glass--pop" role="dialog" aria-label="${esc(m.title)}">
              <div class="h-dialog__head">
                <div class="hc-flex-1">
                  <h3 class="h-dialog__title">${esc(m.title)}</h3>
                  <p class="h-dialog__desc">${esc(m.desc)}</p>
                </div>
                <button class="h-ibtn h-ibtn--ghost" data-act="close-modal" aria-label="关闭"><i class="h-i" data-i="x" data-s="18"></i></button>
              </div>
              <div class="h-dialog__foot">
                <button class="h-btn h-btn--ghost" data-act="close-modal">取消</button>
                <button class="h-btn h-btn--ink" data-act="confirm-ok">确认执行</button>
              </div>
            </div>
          </div>
        `;
      }

      if (m.type === 'file-view') {
        const isEditing = Boolean(m.editing);
        const curText = isEditing ? (m.draft != null ? m.draft : m.content) : m.content;
        const isMd = /\.(md|markdown)$/i.test(m.name || '');
        return `
          <div class="${scrimCls}" data-act="close-modal-bg">
            <div class="h-dialog h-glass h-glass--pop hc-dialog--file" role="dialog" aria-label="${esc(m.name)}">
              <div class="hc-file-head">
                <div class="hc-flex-1">
                  <h3 class="h-dialog__title">${esc(m.name)}（${m.size_kb} KB${isEditing ? ' · 编辑中' : ''}）</h3>
                  <div class="hc-dim hc-break-all">${esc(m.path)}</div>
                </div>
                <div class="hc-flex-row">
                  ${m.editable ? `
                    <div class="h-seg h-seg--sm" role="group" aria-label="模式切换">
                      <button class="${!isEditing ? 'is-on' : ''}" data-act="file-edit-cancel">预览</button>
                      <button class="${isEditing ? 'is-on' : ''}" data-act="file-edit-start">编辑</button>
                    </div>
                  ` : ''}
                  ${isEditing ? `<button class="h-btn h-btn--ink h-btn--sm" data-act="file-edit-save" ${m.saving ? 'disabled' : ''}>${m.saving ? '保存中…' : '备份并保存'}</button>` : ''}
                  <button class="h-ibtn h-ibtn--ghost" data-act="close-modal" aria-label="关闭"><i class="h-i" data-i="x" data-s="18"></i></button>
                </div>
              </div>
              ${m.truncated ? `<div class="hc-warn-text">文件超过 256 KB，当前仅只读展示前段，暂不支持在线编辑。</div>` : ''}
              <div class="hc-file-body">
                ${isEditing
                  ? `<textarea id="hc-file-editor" class="hc-code-editor" spellcheck="false">${esc(curText)}</textarea>`
                  : (isMd
                    ? `<div class="hc-file-scroll"><div class="hc-md-doc">${renderMarkdownDoc(m.content)}</div></div>`
                    : `<pre class="h-pre hc-pre-scroll">${esc(m.content)}</pre>`)
                }
              </div>
              <div class="hc-file-foot">
                <span class="hc-dim" id="hc-file-meta">${isEditing ? `当前 ${curText.length} 字 · 支持 ⌘S / Ctrl+S 备份并保存` : (m.editable ? '切到「编辑」可直接修改并保存，写回前自动备份原件' : '只读预览')}</span>
              </div>
            </div>
          </div>
        `;
      }

      if (m.type === 'output') {
        return `
          <div class="${scrimCls}" data-act="close-modal-bg">
            <div class="h-dialog h-glass h-glass--pop hc-dialog--wide" role="dialog" aria-label="${esc(m.title)}">
              <div class="h-dialog__head">
                <h3 class="h-dialog__title">${esc(m.title)}</h3>
                <button class="h-ibtn h-ibtn--ghost" data-act="close-modal" aria-label="关闭"><i class="h-i" data-i="x" data-s="18"></i></button>
              </div>
              <pre class="h-pre hc-pre-scroll">${esc(m.content)}</pre>
              ${m.extraPrompt ? `<div class="h-dialog__foot"><button class="h-btn h-btn--ink" data-act="modal-send-chat">带内容开对话</button></div>` : ''}
            </div>
          </div>
        `;
      }

      if (m.type === 'new-issue') {
        const cats = (state.data && state.data.board && state.data.board.categories) || [];
        const v = m.draft || m.prefill || {};
        const sevVal = v.severity || 'P1 反复摩擦';
        const busy = Boolean(m.submitting);
        return `
          <div class="${scrimCls}" data-act="close-modal-bg">
            <div class="h-dialog h-glass h-glass--pop hc-dialog--wide" role="dialog" aria-label="新建迭代需求">
              <div class="h-dialog__head">
                <h3 class="h-dialog__title">新建迭代需求（${esc(state.data.board.next_issue_code)}）</h3>
                <button class="h-ibtn h-ibtn--ghost" data-act="close-modal" aria-label="关闭" ${busy ? 'disabled' : ''}><i class="h-i" data-i="x" data-s="18"></i></button>
              </div>
              <div class="hc-stack">
                <div class="h-field"><label class="h-label">需求标题<i>*</i></label><input class="h-input" id="f-title" value="${esc(v.title || '')}" placeholder="用一句话写清要解决的问题" ${busy ? 'disabled' : ''}/></div>
                <div class="h-grid h-grid--2">
                  <div class="h-field"><label class="h-label">所属分类</label>${window.HarnessUI ? window.HarnessUI.renderSelectField({ id: 'f-cat', value: v.category || cats[0] || '', options: cats.map((c) => ({ value: c, label: c })), disabled: busy }) : `<input class="h-input" id="f-cat" value="${esc(v.category || cats[0] || '')}" ${busy ? 'disabled' : ''}/>`}</div>
                  <div class="h-field"><label class="h-label">严重度</label>${window.HarnessUI ? window.HarnessUI.renderSelectField({ id: 'f-sev', value: sevVal, options: ['P0 阻塞运行', 'P1 反复摩擦', 'P2 体验优化'].map((s) => ({ value: s, label: s })), disabled: busy }) : `<input class="h-input" id="f-sev" value="${esc(sevVal)}" ${busy ? 'disabled' : ''}/>`}</div>
                </div>
                <div class="h-field"><label class="h-label">现象与复现</label><textarea class="h-input" id="f-detail" placeholder="写清触发场景或体检读数" ${busy ? 'disabled' : ''}>${esc(v.detail || '')}</textarea></div>
                <div class="h-field"><label class="h-label">预计改动位置</label><input class="h-input" id="f-target" value="${esc(v.target || '')}" placeholder="例如 AGENTS.md / 某脚本路径" ${busy ? 'disabled' : ''}/></div>
                ${busy ? `
                  <div class="hc-submitting-box">
                    <div class="hc-flex-between"><span class="hc-dim-sm">正在写入飞书多维表并刷新看板…</span><span class="hc-dim">请稍候</span></div>
                    <div class="h-bar h-bar--busy"><i></i></div>
                  </div>
                ` : ''}
                ${m.error ? `<div class="hc-modal-err">提交失败：${esc(m.error)}</div>` : ''}
              </div>
              <div class="h-dialog__foot">
                <button class="h-btn h-btn--ghost" data-act="close-modal" ${busy ? 'disabled' : ''}>取消</button>
                <button class="h-btn h-btn--ink" data-act="submit-issue" ${busy ? 'disabled' : ''}>${busy ? '正在写入飞书…' : '保存需求'}</button>
              </div>
            </div>
          </div>
        `;
      }

      if (m.type === 'new-idea') {
        const v = m.draft || {};
        const fitVal = v.fit || '高价值立即可用';
        const busy = Boolean(m.submitting);
        return `
          <div class="${scrimCls}" data-act="close-modal-bg">
            <div class="h-dialog h-glass h-glass--pop hc-dialog--wide" role="dialog" aria-label="记录新灵感">
              <div class="h-dialog__head">
                <h3 class="h-dialog__title">记录新灵感（${esc(state.data.board.next_idea_code)}）</h3>
                <button class="h-ibtn h-ibtn--ghost" data-act="close-modal" aria-label="关闭" ${busy ? 'disabled' : ''}><i class="h-i" data-i="x" data-s="18"></i></button>
              </div>
              <div class="hc-stack">
                <div class="h-field"><label class="h-label">灵感主题<i>*</i></label><input class="h-input" id="i-title" value="${esc(v.title || '')}" placeholder="例如：把体检分变化做成每周五自动总结" ${busy ? 'disabled' : ''}/></div>
                <div class="h-field"><label class="h-label">核心机制与想法</label><textarea class="h-input" id="i-mech" placeholder="为什么有价值、大概怎么落地" ${busy ? 'disabled' : ''}>${esc(v.mechanism || '')}</textarea></div>
                <div class="h-field"><label class="h-label">适配评估</label>${window.HarnessUI ? window.HarnessUI.renderSelectField({ id: 'i-fit', value: fitVal, options: ['高价值立即可用', '中期观察', '暂不引入'].map((f) => ({ value: f, label: f })), disabled: busy }) : `<input class="h-input" id="i-fit" value="${esc(fitVal)}" ${busy ? 'disabled' : ''}/>`}</div>
                ${busy ? `
                  <div class="hc-submitting-box">
                    <div class="hc-flex-between"><span class="hc-dim-sm">正在写入飞书灵感池…</span><span class="hc-dim">请稍候</span></div>
                    <div class="h-bar h-bar--busy"><i></i></div>
                  </div>
                ` : ''}
                ${m.error ? `<div class="hc-modal-err">保存失败：${esc(m.error)}</div>` : ''}
              </div>
              <div class="h-dialog__foot">
                <button class="h-btn h-btn--ghost" data-act="close-modal" ${busy ? 'disabled' : ''}>取消</button>
                <button class="h-btn h-btn--ink" data-act="submit-idea" ${busy ? 'disabled' : ''}>${busy ? '正在保存…' : '保存灵感'}</button>
              </div>
            </div>
          </div>
        `;
      }

      if (m.type === 'new-loop-run') {
        const pf = m.draft || m.prefill || {};
        const busy = Boolean(m.submitting);
        const typeVal = pf.test_type || 'context-xray';
        return `
          <div class="${scrimCls}" data-act="close-modal-bg">
            <div class="h-dialog h-glass h-glass--pop hc-dialog--wide" role="dialog" aria-label="沉淀测试结论">
              <div class="h-dialog__head">
                <h3 class="h-dialog__title">沉淀一次测试结论</h3>
                <button class="h-ibtn h-ibtn--ghost" data-act="close-modal" aria-label="关闭" ${busy ? 'disabled' : ''}><i class="h-i" data-i="x" data-s="18"></i></button>
              </div>
              <div class="hc-stack">
                <div class="h-grid h-grid--2">
                  <div class="h-field"><label class="h-label">测试类型</label>
                    ${window.HarnessUI ? window.HarnessUI.renderSelectField({
                      id: 'lr-type',
                      value: typeVal,
                      disabled: busy,
                      options: [
                        { value: 'context-xray', label: 'context-xray（上下文透视）' },
                        { value: 'prompt-ab', label: 'prompt-ab（提示词对照）' },
                        { value: 'skill-eval', label: 'skill-eval（技能评测）' },
                        { value: 'workflow', label: 'workflow（流程测试）' },
                        { value: 'other', label: 'other（其他）' },
                      ],
                    }) : `<input class="h-input" id="lr-type" value="${esc(typeVal)}" ${busy ? 'disabled' : ''}/>`}
                  </div>
                  <div class="h-field"><label class="h-label">关联会话 ID（选填）</label><input class="h-input" id="lr-sid" value="${esc(pf.session_id || '')}" placeholder="如 6de60b48-..." ${busy ? 'disabled' : ''}/></div>
                </div>
                <div class="h-grid h-grid--2">
                  <div class="h-field"><label class="h-label">样本名称</label><input class="h-input" id="lr-sample" value="${esc(pf.sample_name || '')}" ${busy ? 'disabled' : ''}/></div>
                  <div class="h-field"><label class="h-label">场景标签</label><input class="h-input" id="lr-scenario" value="${esc(pf.scenario_tag || '')}" ${busy ? 'disabled' : ''}/></div>
                </div>
                <div class="h-field"><label class="h-label">一句话核心发现<i>*</i></label><textarea class="h-input" id="lr-finding" ${busy ? 'disabled' : ''}>${esc(pf.core_finding || '')}</textarea></div>
                <div class="h-field"><label class="h-label">主要抢戏源（逗号分隔，最多 3 条）</label><input class="h-input" id="lr-distractors" value="${esc(pf.distractors || '')}" ${busy ? 'disabled' : ''}/></div>
                <div class="h-field"><label class="h-label">优化建议（每行一条：标题 | 改法）</label><textarea class="h-input" id="lr-suggestions" ${busy ? 'disabled' : ''}>${esc(pf.suggestions || '')}</textarea></div>
                ${busy ? `
                  <div class="hc-submitting-box">
                    <div class="hc-flex-between"><span class="hc-dim-sm">正在提纯归并并写入观察池…</span><span class="hc-dim">请稍候</span></div>
                    <div class="h-bar h-bar--busy"><i></i></div>
                  </div>
                ` : ''}
                ${m.error ? `<div class="hc-modal-err">写入失败：${esc(m.error)}</div>` : ''}
              </div>
              <div class="h-dialog__foot">
                <button class="h-btn h-btn--ghost" data-act="close-modal" ${busy ? 'disabled' : ''}>取消</button>
                <button class="h-btn h-btn--ink" data-act="submit-loop-run" ${busy ? 'disabled' : ''}>${busy ? '正在写入…' : '保存记录'}</button>
              </div>
            </div>
          </div>
        `;
      }
      return '';
    }

    function render(opts = {}) {
      const activeRoot = typeof root.getRootNode === 'function' ? root.getRootNode() : document;
      const activeEl = (activeRoot && activeRoot.activeElement) || document.activeElement;
      const restoreSearchFocus = Boolean(activeEl && activeEl.id === 'hc-local-search');
      const searchSelStart = restoreSearchFocus ? activeEl.selectionStart : null;
      const searchSelEnd = restoreSearchFocus ? activeEl.selectionEnd : null;
      if (restoreSearchFocus && typeof activeEl.value === 'string' && activeEl.value !== state.localSearchQuery) {
        state.localSearchQuery = activeEl.value;
      }
      state.localSearchComposing = false;
      const prevScrollEl = root.querySelector('.h-panel__body');
      const prevScrollTop = prevScrollEl ? prevScrollEl.scrollTop : 0;
      root.setAttribute('data-palette', state.palette);
      const d = state.data;
      const an = collectAnomalies();

      let bodyHtml = '<div class="h-empty"><div class="h-wait"><canvas class="h-knot" data-state="think"></canvas><span>正在读取本机系统状态…</span></div></div>';
      if (d) {
        if (state.view === 'home') bodyHtml = renderHomeView(d);
        else if (state.view === 'xray') bodyHtml = renderXrayView(d.loop);
        else if (state.view === 'health') bodyHtml = renderHealthView(d.health, d.ops);
        else if (state.view === 'files') bodyHtml = renderFilesView(d.modules);
        else if (state.view === 'board') bodyHtml = renderBoardView(d.board);
      }

      const shellClass = standalone
        ? `h-root h-panel hc-shell standalone ${state.open ? 'open' : ''}`
        : `h-root h-glass h-glass--shell h-panel hc-shell popover ${state.open ? 'open' : ''}`;

      window.HarnessUI.renderInto(root, `
        <div class="${shellClass}" data-palette="${esc(state.palette)}">
          <header class="h-panel__bar hc-topbar" data-hc-drag data-tip="${standalone ? '' : '拖动移动窗口，双击恢复默认位置与尺寸'}">
            <div class="h-panel__id">
              <button class="hc-brand-btn" data-open-view="home" data-tip="回到总览首页">
                <span class="h-mark"><i class="h-i" data-i="pulse" data-s="16"></i></span>
                <div>
                  <div class="h-panel__title">系统中控</div>
                  <div class="h-panel__sub"><span class="h-dot h-dot--on h-dot--live"></span>${state.loading ? '正在刷新…' : '本地服务在线'}</div>
                </div>
              </button>
            </div>
            <div class="h-panel__acts">
              ${an.total > 0 ? `<button class="h-badge h-badge--danger" data-act="open-alerts" aria-label="${an.total} 项告警" data-tip="检测到 ${an.total} 项自检警告或架构提醒，点击查看"><i class="h-i" data-i="alert" data-s="14"></i>${an.total}</button>` : ''}
              <div class="hc-settings-wrap">
                <button class="h-ibtn ${state.skinMenuOpen ? 'is-on' : ''}" data-act="toggle-skin" data-tip="外观主题" aria-label="外观主题" aria-expanded="${state.skinMenuOpen}"><i class="h-i" data-i="palette" data-s="17"></i></button>
                ${state.skinMenuOpen ? `
                  <div class="h-glass h-glass--pop hc-settings-pop" role="dialog" aria-label="外观主题" style="min-width:252px;">
                    ${window.HarnessThemeBus && typeof window.HarnessThemeBus.renderModuleSkinPicker === 'function'
                      ? window.HarnessThemeBus.renderModuleSkinPicker(MODULE_ID, state.skinDrop)
                      : `<div class="hc-theme-opts">
                          <button class="hc-theme-opt ${state.paletteMode === 'auto' ? 'is-on' : ''}" data-pal="auto"><span class="hc-swatch hc-swatch--auto"></span>跟随系统</button>
                          <button class="hc-theme-opt ${state.paletteMode === 'her' ? 'is-on' : ''}" data-pal="her"><span class="hc-swatch hc-swatch--her"></span>素白</button>
                          <button class="hc-theme-opt ${state.paletteMode === 'spring' ? 'is-on' : ''}" data-pal="spring"><span class="hc-swatch hc-swatch--spring"></span>春带彩</button>
                          <button class="hc-theme-opt ${state.paletteMode === 'night' ? 'is-on' : ''}" data-pal="night"><span class="hc-swatch hc-swatch--night"></span>暗夜</button>
                        </div>`}
                  </div>
                ` : ''}
              </div>
              <div class="hc-settings-wrap">
                <button class="h-ibtn ${state.settingsOpen ? 'is-on' : ''}" data-act="toggle-settings" data-tip="设置与操作" aria-label="设置与操作" aria-expanded="${state.settingsOpen}"><i class="h-i" data-i="gear" data-s="18"></i></button>
                ${state.settingsOpen ? `
                  <div class="h-glass h-glass--pop hc-settings-pop" role="dialog" aria-label="设置与操作" style="min-width:176px;">
                    <button class="h-btn h-btn--soft h-btn--sm hc-full-btn" data-act="refresh-all" data-tip="重新扫描本机状态"><i class="h-i" data-i="sync" data-s="14"></i>${state.loading ? '正在刷新…' : '刷新本机状态'}</button>
                  </div>
                ` : ''}
              </div>
              ${window.__praiseMe?.renderButtonHtml?.('system-control', { className: 'h-ibtn', extraAttr: 'data-act="open-praise-me"' }) || ''}
              ${window.__mindPack?.renderButtonHtml?.({ className: 'h-ibtn', extraAttr: 'data-act="open-mind-pack"' }) || ''}
              ${!standalone ? `<button class="h-ibtn h-ibtn--ghost" data-act="close-pop" aria-label="关闭" data-tip="关闭"><i class="h-i" data-i="x" data-s="18"></i></button>` : ''}
            </div>
          </header>
          <div class="h-panel__body hc-body">
            ${bodyHtml}
          </div>
          ${renderModal()}
          ${state.toast ? `<div class="hc-toast-wrap"><div class="h-toast">${esc(state.toast)}</div></div>` : ''}
          ${!standalone ? '<div class="hc-rz hc-rz-e" data-hc-rz="e"></div><div class="hc-rz hc-rz-s" data-hc-rz="s"></div><div class="hc-rz hc-rz-se" data-hc-rz="se" aria-hidden="true"><span class="h-panel__grip"></span></div>' : ''}
        </div>
      `);

      applyThemeAttributes();
      // 挂载规范图标、活件、柔光动效与纯 DOM 下拉框
      if (window.HarnessUI?.mountHelpers) {
        window.HarnessUI.mountHelpers(root);
      } else {
        try { window.HIcons?.mount?.(root); } catch {}
        try { window.HKnot?.mount?.(root); } catch {}
        try { window.HLively?.mount?.(root); } catch {}
      }

      if (!standalone) applyGeometry();
      const nextScrollEl = root.querySelector('.h-panel__body');
      if (nextScrollEl) {
        nextScrollEl.scrollTop = opts.resetScroll ? 0 : prevScrollTop;
      }
      if (restoreSearchFocus) {
        const nextSearch = root.querySelector('#hc-local-search');
        if (nextSearch) {
          nextSearch.focus({ preventScroll: true });
          if (typeof searchSelStart === 'number' && typeof searchSelEnd === 'number') {
            try { nextSearch.setSelectionRange(searchSelStart, searchSelEnd); } catch {}
          }
        }
      }
    }

    function localSearchScopeLabel(sc) {
      return sc === 'memory' ? '记忆' : sc === 'sessions' ? '对话' : '文档';
    }

    function renderLocalSearchSnippet(snippet, highlights) {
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
        out += esc(chars.slice(pos, s).join('')) + `<mark class="hc-search-mark">${esc(chars.slice(s, e).join(''))}</mark>`;
        pos = e;
      }
      out += esc(chars.slice(pos).join(''));
      return out;
    }

    function buildLocalSearchMeta() {
      const ldata = state.localSearchData;
      const litems = (ldata && ldata.ok && Array.isArray(ldata.items)) ? ldata.items : [];
      if (ldata && ldata.ok) return `命中 ${litems.length} 条 · ${ldata.elapsed_ms ?? 0} ms · 0 Token`;
      if (ldata && ldata.ok === false) return ldata.error || '检索失败';
      return state.localSearchLoading ? '检索中…' : '支持中英文子串秒搜 · 0 Token';
    }

    function buildLocalSearchResultsHtml() {
      const lq = state.localSearchQuery.trim();
      if (!lq) return '';
      const ldata = state.localSearchData;
      const litems = (ldata && ldata.ok && Array.isArray(ldata.items)) ? ldata.items : [];
      if ((state.localSearchLoading || !ldata) && !litems.length) {
        return '<div class="hc-dim">正在检索本地索引…</div>';
      }
      if (ldata && ldata.ok === false) {
        return `<div class="h-empty"><p class="h-empty__line">${esc(ldata.error || '本地索引检索失败')}</p></div>`;
      }
      if (litems.length === 0) {
        return '<div class="h-empty"><p class="h-empty__line">未命中本地条目</p><span class="hc-dim">可尝试缩短关键词、切换范围，或点右上角「增量刷新」。</span></div>';
      }
      return `<div class="h-group">${litems.map((it) => {
        const canPreview = Boolean(it.abs_path);
        const attrs = canPreview
          ? `data-act="preview-file" data-path="${esc(it.abs_path)}"`
          : `data-act="local-search-session" data-title="${esc(it.title)}" data-snippet="${esc(it.snippet)}"`;
        return `
          <button type="button" class="h-row h-row--lg h-row--link" ${attrs}>
            <div class="h-row__main">
              <div class="h-row__title">${esc(it.title)}</div>
              <div class="h-row__sub">${renderLocalSearchSnippet(it.snippet, it.highlights)}</div>
              <div class="h-row__meta">
                <span class="h-badge">${localSearchScopeLabel(it.scope)}</span>
                <span>${esc(it.rel_path)}${it.line_no ? ` · L${it.line_no}` : ''}</span>
              </div>
            </div>
          </button>
        `;
      }).join('')}</div>`;
    }

    function patchLocalSearchDom() {
      const metaEl = root.querySelector('#hc-local-search-meta');
      const resEl = root.querySelector('#hc-local-search-results');
      if (!metaEl || !resEl) return;
      metaEl.textContent = buildLocalSearchMeta();
      window.HarnessUI.renderInto(resEl, buildLocalSearchResultsHtml());
    }

    async function runLocalSearchNow() {
      if (state.localSearchTimer) {
        clearTimeout(state.localSearchTimer);
        state.localSearchTimer = null;
      }
      const q = state.localSearchQuery.trim();
      const seq = ++state.localSearchSeq;
      if (!q) {
        state.localSearchLoading = false;
        state.localSearchData = null;
        patchLocalSearchDom();
        return;
      }
      state.localSearchLoading = true;
      patchLocalSearchDom();
      const res = await rpc('local_search', {
        q,
        scope: state.localSearchScope,
        limit: 20,
      }).catch(() => ({ ok: false, items: [], error: '检索请求失败' }));
      if (seq !== state.localSearchSeq) return;
      state.localSearchLoading = false;
      state.localSearchData = res && res.ok ? res : { ok: false, items: [], error: (res && res.error) || '检索失败' };
      patchLocalSearchDom();
    }

    function scheduleLocalSearch() {
      if (state.localSearchTimer) clearTimeout(state.localSearchTimer);
      if (!state.localSearchQuery.trim()) {
        runLocalSearchNow();
        return;
      }
      state.localSearchTimer = setTimeout(() => {
        state.localSearchTimer = null;
        runLocalSearchNow();
      }, 200);
    }

    root.addEventListener('compositionstart', (e) => {
      if (e.target && e.target.id === 'hc-local-search') state.localSearchComposing = true;
    });
    root.addEventListener('compositionend', (e) => {
      if (e.target && e.target.id === 'hc-local-search') {
        state.localSearchComposing = false;
        state.localSearchQuery = e.target.value;
        scheduleLocalSearch();
      }
    });
    root.addEventListener('focusout', (e) => {
      if (e.target && e.target.id === 'hc-local-search') state.localSearchComposing = false;
    });

    root.addEventListener('input', (e) => {
      if (e.target && e.target.id === 'hc-local-search') {
        if (state.localSearchComposing || e.isComposing) return;
        state.localSearchQuery = e.target.value;
        scheduleLocalSearch();
        return;
      }
      if (e.target && e.target.id === 'hc-skill-search') {
        state.skillQuery = e.target.value;
        render();
        const el = root.querySelector('#hc-skill-search');
        if (el) { el.focus(); el.setSelectionRange(el.value.length, el.value.length); }
      }
      if (e.target && e.target.id === 'hc-xray-custom-input') {
        state.xrayCustomPrompt = e.target.value;
      }
      if (e.target && e.target.id === 'hc-file-editor' && state.modal && state.modal.type === 'file-view') {
        state.modal.draft = e.target.value;
        const meta = root.querySelector('#hc-file-meta');
        if (meta) meta.textContent = `当前 ${state.modal.draft.length} 字 · 支持 ⌘S / Ctrl+S 备份并保存`;
      }
    });

    root.addEventListener('keydown', (e) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's') {
        if (state.modal && state.modal.type === 'file-view' && state.modal.editing && !state.modal.saving) {
          e.preventDefault();
          const saveBtn = root.querySelector('[data-act="file-edit-save"]');
          if (saveBtn) saveBtn.click();
        }
      }
    });

    root.addEventListener('click', async (e) => {
      if (state.skinMenuOpen && window.HarnessThemeBus && typeof window.HarnessThemeBus.handleSkinPickerClick === 'function') {
        const skinRes = window.HarnessThemeBus.handleSkinPickerClick(e, MODULE_ID, state.skinDrop);
        if (skinRes.handled) {
          state.skinDrop = skinRes.openDrop;
          if (skinRes.closeMenu) state.skinMenuOpen = false;
          if (skinRes.changed) applyThemeAttributes();
          render();
          return;
        }
        if (skinRes.openDrop !== state.skinDrop) state.skinDrop = skinRes.openDrop;
      }
      if (e.target.closest('[data-hselect="1"]')) return;

      const menuBtn = e.target.closest('[data-menu-toggle]');
      if (menuBtn) {
        e.stopPropagation();
        const k = menuBtn.dataset.menuToggle;
        state.openMenuKey = state.openMenuKey === k ? '' : k;
        render();
        return;
      }

      const btn = e.target.closest('[data-act],[data-open-view],[data-sub],[data-pal],[data-status],[data-idea-filter],[data-loop-status],[data-sk-days],[data-sk-filter],[data-sk-sort],[data-local-scope]');
      if (!btn) {
        if (state.openMenuKey || state.settingsOpen || state.skinMenuOpen) { state.openMenuKey = ''; state.settingsOpen = false; state.skinMenuOpen = false; state.skinDrop = ''; render(); }
        return;
      }

      if (state.openMenuKey) state.openMenuKey = '';
      if (state.settingsOpen && btn.dataset.act !== 'toggle-settings') {
        state.settingsOpen = false;
      }
      if (state.skinMenuOpen && btn.dataset.act !== 'toggle-skin' && !btn.dataset.pal) {
        state.skinMenuOpen = false;
        state.skinDrop = '';
      }

      if (btn.dataset.act === 'open-praise-me') {
        e.stopPropagation();
        const hostShell = root.querySelector('.hc-shell.popover');
        if (window.__praiseMe?.toggle) window.__praiseMe.toggle('system-control', btn.getBoundingClientRect(), hostShell ? hostShell.getBoundingClientRect() : null);
        else showToast('「超级小熊」正在加载，请稍候');
        return;
      }
      if (btn.dataset.act === 'open-mind-pack') {
        e.stopPropagation();
        const hostShell = root.querySelector('.hc-shell.popover');
        if (window.__praiseMe?.close) window.__praiseMe.close();
        if (window.__mindPack?.toggle) window.__mindPack.toggle(btn.getBoundingClientRect(), hostShell ? hostShell.getBoundingClientRect() : null);
        else showToast('独立思维行囊正在加载，请稍候');
        return;
      }
      if (btn.dataset.pal) {
        applyPaletteMode(btn.dataset.pal, { broadcast: true, persist: true });
        state.skinMenuOpen = false;
        render();
        return;
      }
      if (btn.dataset.openView) {
        state.view = btn.dataset.openView;
        render({ resetScroll: true });
        if (state.view === 'xray' && !state.xraySessions) await loadXraySessions();
        if (state.view === 'files' && state.filesSub === 'skills' && !state.skillsData) await loadSkillsInventory(false);
        return;
      }
      if (btn.dataset.sub) {
        const [v, s] = btn.dataset.sub.split(':');
        if (v === 'xray') state.xraySub = s;
        else if (v === 'health') state.healthSub = s;
        else if (v === 'files') state.filesSub = s;
        else if (v === 'board') state.boardSub = s;
        render({ resetScroll: true });
        if (v === 'files' && s === 'skills' && !state.skillsData) await loadSkillsInventory(false);
        return;
      }
      if (btn.dataset.skDays !== undefined) {
        state.skillsDays = Number(btn.dataset.skDays);
        await loadSkillsInventory(false);
        return;
      }
      if (btn.dataset.skFilter) {
        state.skillsFilter = btn.dataset.skFilter;
        render();
        if (btn.dataset.skJumpList === '1') {
          const anchor = root.querySelector('#hc-sk-list-anchor');
          if (anchor) anchor.scrollIntoView({ behavior: 'smooth', block: 'start' });
        }
        return;
      }
      if (btn.dataset.skSort) { state.skillsSort = btn.dataset.skSort; render(); return; }
      if (btn.dataset.status) { state.statusFilter = btn.dataset.status; render(); return; }
      if (btn.dataset.ideaFilter) { state.ideaFilter = btn.dataset.ideaFilter; render(); return; }
      if (btn.dataset.loopStatus) { state.loopStatusFilter = btn.dataset.loopStatus; render(); return; }

      const act = btn.dataset.act;
      if (act === 'close-pop') { api.close(); return; }
      if (act === 'toggle-skin') { state.skinMenuOpen = !state.skinMenuOpen; state.settingsOpen = false; state.skinDrop = ''; render(); return; }
      if (act === 'toggle-settings') { state.settingsOpen = !state.settingsOpen; state.skinMenuOpen = false; state.skinDrop = ''; render(); return; }
      if (act === 'open-alerts') { state.modal = { type: 'alerts' }; render(); return; }
      if (act === 'close-modal') {
        if (state.modal && state.modal.submitting) return;
        state.modal = null;
        render();
        return;
      }
      if (act === 'close-modal-bg') {
        if (state.modal && state.modal.submitting) return;
        if (e.target === btn) { state.modal = null; render(); }
        return;
      }
      if (act === 'workspace-edit') {
        state.switchingWorkspace = !state.switchingWorkspace;
        render();
        root.querySelector('#hc-workspace')?.select();
        return;
      }
      if (act === 'workspace-save') {
        const workspaceDir = root.querySelector('#hc-workspace').value.trim();
        const result = await rpc('switch_workspace', { workspaceDir });
        if (!result?.ok) { showToast(result?.error || '切换失败'); return; }
        state.switchingWorkspace = false;
        state.skillsData = null;
        state.localSearchData = null;
        await loadSnapshot(false);
        if (state.localSearchQuery.trim()) runLocalSearchNow();
        if (state.data?.workspaceDir === result.workspaceDir) showToast('已切换主工作区');
        return;
      }
      if (act === 'refresh-all') { await loadSnapshot(false); showToast('已刷新全部数据'); return; }
      if (act === 'skills-refresh') { await loadSkillsInventory(true); showToast('已刷新 Skill 与调用统计'); return; }
      if (act === 'skills-chat-audit') {
        const sd = state.skillsData;
        const lines = ((sd && sd.insights) || []).map((x, i) => `${i + 1}. ${x.title}：${x.detail}`);
        await sendToChat('整理与优化本机 Skill 资产', `@@Harness产品经理 系统中控扫描了本机全部 Skill 与真实调用情况，以下是最新洞察，请帮我给出一份收口与精简建议：\n\n${lines.join('\n')}`);
        return;
      }
      if (act === 'skill-paths') {
        const s = ((state.skillsData && state.skillsData.skills) || []).find((x) => x.name === btn.dataset.sname);
        if (s) {
          const lines = [
            `技能名：${s.name}`,
            `部署状态：${s.deploy_label}`,
            `调用统计：${s.calls > 0 ? `共 ${s.calls} 次（${s.session_count} 场会话，最近 ${s.last_called_at}）` : '暂无调用记录'}`,
            '',
            '各端安装入口：',
            ...(s.entries || []).map((e, i) => `${i + 1}. [${e.source}] ${e.is_symlink ? '软链' : '实体'} (${e.size_kb} KB)\n   入口：${e.path}\n   指向：${e.real_dir}`),
          ];
          openOutputModal(`${s.name} · 多端分布与调用详情`, lines.join('\n'));
        }
        return;
      }
      if (act === 'skill-chat') {
        const s = ((state.skillsData && state.skillsData.skills) || []).find((x) => x.name === btn.dataset.sname);
        const adv = s && s.advice ? `\n系统自动筛出的优化建议：${s.advice}` : '';
        await sendToChat(`优化技能：${btn.dataset.sname}`, `@@Harness产品经理 请帮我审查并优化技能「${btn.dataset.sname}」（文件：${btn.dataset.path}），给出具体精简或收口改动方案。${adv}`);
        return;
      }
      if (act === 'skill-remove-one') {
        const sname = btn.dataset.sname || '';
        const dirPath = btn.dataset.dir || '';
        const removeAll = btn.dataset.all === '1';
        openConfirmModal(
          `移出技能「${sname}」`,
          removeAll
            ? `将把「${sname}」在当前系统各技能目录中的入口全部移出。快捷方式仅解除链接（不动源目录），实体目录会安全移入 ~/.system-control/trash/skills/ 可随时找回。`
            : `将移出路径 ${dirPath}。快捷方式直接解除，实体目录会安全移入 ~/.system-control/trash/skills/ 可随时找回。`,
          async () => {
            showToast(`正在安全移出 ${sname}…`);
            const res = await rpc('skill_remove', { name: sname, dir_path: dirPath, remove_all: removeAll });
            if (res && res.ok) {
              showToast(`已移出 ${sname}（实体文件已备入回收站）`);
              await loadSkillsInventory(true);
              loadSnapshot(false);
            } else {
              showToast((res && res.error) || '移出失败');
            }
          }
        );
        return;
      }
      if (act === 'skills-cleanup-all') {
        const items = (state.skillsData && state.skillsData.optimize_clusters && state.skillsData.optimize_clusters.cleanable) || [];
        if (!items.length) return;
        const names = items.map((x) => `${x.name}(${x.kind === 'broken' ? '失效' : '重复副本'})`).join('、');
        openConfirmModal(
          `一键清理 ${items.length} 项可直接清理的技能入口`,
          `将安全移出：${names}。失效快捷方式直接解除，重复安装的实体副本会移入 ~/.system-control/trash/skills/ 可随时找回。`,
          async () => {
            showToast(`正在批量清理 ${items.length} 项…`);
            const res = await rpc('skill_cleanup', { paths: items.map((x) => x.dir_path) });
            if (res && res.ok) {
              showToast(`已清理 ${(res.removed || []).length} 项（可从回收站恢复）`);
              await loadSkillsInventory(true);
              loadSnapshot(false);
            } else {
              showToast((res && res.error) || '清理失败');
            }
          }
        );
        return;
      }
      if (act === 'skill-chat-role-group') {
        await sendToChat(
          `归并技能到角色：${btn.dataset.role}`,
          `@@系统中控 识别出以下散落在全局的技能与现役角色「${btn.dataset.role}」高度匹配：${btn.dataset.names}。请帮我评估哪些适合归口到该角色按需加载，并给出安全整理方案。`
        );
        return;
      }
      if (act === 'skill-chat-merge-group') {
        await sendToChat(
          `整理技能工作流：${btn.dataset.title}`,
          `@@系统中控 检测到协同技能工作流「${btn.dataset.title}」，包含：${btn.dataset.names}。请结合本机跨端调用次数，帮我给出一份合并留强或精简方案。`
        );
        return;
      }
      if (act === 'skill-chat-role-create') {
        await sendToChat(
          `基于技能组新建角色：${btn.dataset.title}`,
          `@@角色管理 请帮我以工作流聚类「${btn.dataset.title}」为起点（关联技能：${btn.dataset.names}），按 Role Designer v2 规范走一次角色起草与边界确认，确认后再装配建档。`
        );
        return;
      }
      if (act === 'skill-chat-batch') {
        await sendToChat(
          `批量评估：${btn.dataset.kind}`,
          `@@系统中控 请帮我批量评估以下「${btn.dataset.kind}」列表，标出哪些可以直接移出当前系统、哪些值得保留或瘦身：\n\n${btn.dataset.names}`
        );
        return;
      }
      if (act === 'skill-chat-broken') {
        await sendToChat(`清理失效技能：${btn.dataset.sname}`, `@@Harness产品经理 系统中控检测到一处失效技能快捷方式「${btn.dataset.sname}」（路径：${btn.dataset.path}），目标目录已不存在，请帮我核查后清理或修复指向。`);
        return;
      }
      if (act === 'toggle-passed-health') { state.showPassedHealth = !state.showPassedHealth; render(); return; }
      if (act === 'toggle-skipped-health') { state.showSkippedHealth = !state.showSkippedHealth; render(); return; }
      if (act === 'toggle-all-skills') { state.showAllSkills = !state.showAllSkills; render(); return; }
      if (act === 'toggle-loop-runs') { state.showLoopRuns = !state.showLoopRuns; render(); return; }
      if (act === 'toggle-releases') { state.showReleases = !state.showReleases; render(); return; }
      if (act === 'toggle-dup-skills') { state.onlyDupSkills = !state.onlyDupSkills; render(); return; }
      if (act === 'xray-scope') { state.xrayScope = btn.dataset.scope || 'pinned'; render(); return; }
      if (act === 'xray-refresh') { await loadXraySessions(); showToast('已刷新会话列表'); return; }
      if (act === 'xray-open-board') {
        const res = await rpc('xray_open_board', { session_id: btn.dataset.sid, palette: state.palette });
        if (res && res.ok) showToast('已弹出流式透视大窗口');
        else showToast((res && res.error) || '打开透视页失败');
        return;
      }
      if (act === 'xray-launch-sample') { await startXrayTestSession({ mode: 'sample', session_id: btn.dataset.sid }); return; }
      if (act === 'xray-launch-custom') {
        const q = (root.querySelector('#hc-xray-custom-input')?.value || state.xrayCustomPrompt || '').trim();
        await startXrayTestSession({ mode: 'custom', custom_prompt: q });
        return;
      }
      if (act === 'chat-anomalies-all') {
        const an = collectAnomalies();
        const lines = [];
        an.conflicts.forEach((c, i) => lines.push(`${i + 1}. [架构提醒·${c.type}] ${c.title}（建议：${c.advice}）`));
        an.healthItems.forEach((it) => lines.push(`- [体检·${it.status}] ${it.name}：${it.reading}`));
        state.modal = null;
        render();
        await sendToChat(
          `处理 ${an.total} 项系统异常与提醒`,
          `@@Harness产品经理 系统中控当前检测到 ${an.total} 项待关注异常与架构提醒，请逐条给出最小改动处理方案：\n\n${lines.join('\n')}`
        );
        return;
      }
      if (act === 'chat-conflict-one') {
        const c = ((state.data && state.data.board && state.data.board.conflicts) || [])[Number(btn.dataset.cidx)];
        if (!c) return;
        state.modal = null;
        render();
        await sendToChat(
          `处理提醒：${c.type}`,
          `@@Harness产品经理 系统中控检测到一条提醒：\n- 类型：${c.type}\n- 现象：${c.title}\n- 关联：${(c.related || []).join(', ') || '无'}\n- 建议：${c.advice}\n\n请帮我核查并给处理方案。`
        );
        return;
      }
      if (act === 'pull-board') {
        showToast('正在从飞书拉取最新数据…');
        const res = await rpc('board_pull', {});
        if (res && res.ok) { state.data.board = res.board; showToast('飞书同步完成'); }
        else showToast((res && res.error) || '同步失败');
        render();
        return;
      }
      if (act === 'goto-board-issue') {
        state.modal = null;
        state.view = 'board';
        state.boardSub = 'issues';
        state.statusFilter = btn.dataset.issueStatus || '全部';
        render({ resetScroll: true });
        return;
      }
      if (act === 'open-new-issue') { state.modal = { type: 'new-issue' }; render(); return; }
      if (act === 'submit-issue') {
        if (!state.modal || state.modal.submitting) return;
        const readField = (sel) => {
          const el = root.querySelector(sel);
          return window.HarnessUI ? window.HarnessUI.getSelectValue(el) : (el?.value || '');
        };
        const payload = {
          title: (root.querySelector('#f-title')?.value || '').trim(),
          category: readField('#f-cat'),
          severity: readField('#f-sev'),
          detail: root.querySelector('#f-detail')?.value || '',
          target: root.querySelector('#f-target')?.value || '',
        };
        if (!payload.title) { state.modal.draft = payload; state.modal.error = '需求标题不能为空'; render(); return; }
        state.modal.draft = payload; state.modal.error = ''; state.modal.submitting = true; render();
        const res = await rpc('issue_create', payload);
        if (res && res.ok) {
          state.data.board = res.board;
          state.modal = null;
          showToast(`已创建 ${res.code} 并同步到飞书`);
          render();
          loadSnapshot(false);
        }
        else { if (state.modal) { state.modal.submitting = false; state.modal.error = (res && res.error) || '写入飞书失败'; } render(); }
        return;
      }
      if (act === 'close-issue') {
        const rid = btn.dataset.rid, code = btn.dataset.code;
        openConfirmModal(`确认关闭 ${code}`, '将把该需求状态更新为「已关闭」并回写飞书多维表。', async () => {
          const res = await rpc('issue_status', { record_id: rid, status: '已关闭', verify_result: '经用户在系统中控确认实测通过' });
          if (res && res.ok) { state.data.board = res.board; showToast(`${code} 已关闭`); }
          else showToast((res && res.error) || '更新失败');
        });
        return;
      }
      if (act === 'test-issue') {
        const res = await rpc('issue_status', { record_id: btn.dataset.rid, status: '待新窗口实测' });
        if (res && res.ok) { state.data.board = res.board; showToast(`${btn.dataset.code} 已移至待测`); }
        else showToast((res && res.error) || '更新失败');
        render();
        return;
      }
      if (act === 'chat-issue') {
        const it = state.data.board.issues.find((x) => x.code === btn.dataset.code);
        if (it) await sendToChat(`处理 ${it.code}`, `@@Harness产品经理 请处理迭代需求 ${it.code}「${it.title}」（分类：${it.category}，严重度：${it.severity}，现象：${it.detail}，改动位置：${it.target}）。`);
        return;
      }
      if (btn.dataset.localScope) {
        state.localSearchScope = btn.dataset.localScope || 'all';
        root.querySelectorAll('[data-local-scope]').forEach((c) => {
          c.classList.toggle('is-on', c.dataset.localScope === state.localSearchScope);
        });
        if (state.localSearchQuery.trim()) runLocalSearchNow();
        return;
      }
      if (act === 'local-search-reindex') {
        if (state.localSearchReindexing) return;
        state.localSearchReindexing = true;
        showToast('正在增量刷新本地索引…');
        try {
          const res = await rpc('local_search_reindex', {}).catch(() => ({ ok: false }));
          if (res && res.ok) {
            const st = res.stats || {};
            showToast(`索引已刷新：共 ${st.total_count ?? 0} 条（更新 ${res.upserted ?? 0} · 耗时 ${res.elapsed_ms ?? 0} ms）`);
            if (state.localSearchQuery.trim()) await runLocalSearchNow();
          } else {
            showToast((res && res.error) || '刷新索引失败');
          }
        } finally {
          state.localSearchReindexing = false;
        }
        return;
      }
      if (act === 'local-search-session') {
        const title = btn.dataset.title || '历史记录';
        const snippet = btn.dataset.snippet || '';
        showToast(`${title}：${snippet.slice(0, 80)}`);
        return;
      }
      if (act === 'preview-file') {
        const res = await rpc('preview_file', { path: btn.dataset.path });
        if (res && res.ok) {
          state.modal = {
            type: 'file-view',
            path: res.path, name: res.name, size_kb: res.size_kb,
            content: res.content, draft: res.content,
            truncated: Boolean(res.truncated),
            editable: res.editable !== false && !res.truncated,
            editing: false, saving: false,
          };
          render();
        } else showToast((res && res.error) || '无法预览');
        return;
      }
      if (act === 'file-edit-start' && state.modal && state.modal.type === 'file-view') {
        state.modal.editing = true; state.modal.draft = state.modal.content; render();
        const ed = root.querySelector('#hc-file-editor'); if (ed) ed.focus();
        return;
      }
      if (act === 'file-edit-cancel' && state.modal && state.modal.type === 'file-view') {
        state.modal.editing = false; state.modal.draft = state.modal.content; render(); return;
      }
      if (act === 'file-edit-save' && state.modal && state.modal.type === 'file-view') {
        const m = state.modal;
        if (m.saving) return;
        const ed = root.querySelector('#hc-file-editor');
        const nextContent = ed ? ed.value : (m.draft != null ? m.draft : m.content);
        m.draft = nextContent; m.saving = true; render();
        const res = await rpc('save_file', { path: m.path, content: nextContent });
        m.saving = false;
        if (res && res.ok) {
          m.content = res.content; m.draft = res.content; m.size_kb = res.size_kb; m.editing = false;
          showToast(`已保存 ${res.name}（已自动备份原件）`); render(); loadSnapshot(false);
        } else { showToast((res && res.error) || '保存失败'); render(); }
        return;
      }
      if (act === 'slim-file') {
        await sendToChat(`瘦身 ${btn.dataset.name}`, `@@Harness产品经理 请检查 ${btn.dataset.path} 的体积与冗余条款，给出瘦身方案。`);
        return;
      }
      if (act === 'run-health') {
        showToast('正在执行 12 项体检…');
        const res = await rpc('health_run', {});
        if (res && res.ok) { state.data.health = res; showToast(`体检完成：${res.score}/100 分`); }
        else showToast((res && res.error) || '体检失败');
        render();
        return;
      }
      if (act === 'chat-health') {
        const h = state.data.health;
        const warns = h.items.filter((x) => x.status !== 'PASS').map((x) => `- [${x.status}] ${x.name}：${x.reading}`).join('\n');
        await sendToChat('Harness 健康体检分析', `@@Harness产品经理 本次 12 项体检得分 ${h.score}/100，请针对以下异常项给出改动提案：\n${warns}`);
        return;
      }
      if (act === 'health-to-issue') {
        state.modal = {
          type: 'new-issue',
          prefill: { title: `修复体检异常：${btn.dataset.name}`, category: '可观测与体检', detail: `体检读数：${btn.dataset.reading}`, target: btn.dataset.target },
        };
        render();
        return;
      }
      if (act === 'run-script') {
        const id = btn.dataset.id, ro = btn.dataset.readonly === '1', name = btn.dataset.name;
        const execNow = async (confirmed) => {
          showToast(`正在运行：${name}…`);
          const res = await rpc('script_run', { id, confirmed });
          if (res && res.ok) openOutputModal(`${name}（耗时 ${res.elapsed}s）`, res.output);
          else openOutputModal(`${name}（执行失败）`, (res && (res.output || res.error)) || '未知错误');
        };
        if (ro) await execNow(false);
        else openConfirmModal(`确认运行「${name}」`, '该脚本可能修改本地日志或记忆文件，确认要立即执行吗？', () => execNow(true));
        return;
      }
      if (act === 'svc-logs') {
        const label = btn.dataset.label;
        const res = await rpc('service_logs', { label });
        if (res && res.ok) openOutputModal(`${label} 最近日志`, res.logs, `@@Harness产品经理 请帮我排查后台服务 ${label} 的运行日志：\n\n${res.logs.slice(-2500)}`);
        else showToast((res && res.error) || '读取日志失败');
        return;
      }
      if (act === 'svc-restart') {
        const label = btn.dataset.label;
        openConfirmModal(`确认重启服务 ${label}`, '将通过系统服务管理器重新加载该后台服务，确认继续吗？', async () => {
          const res = await rpc('service_restart', { label, confirmed: true });
          if (res && res.ok) { showToast(res.message); await loadSnapshot(false); }
          else showToast((res && res.error) || '重启失败');
        });
        return;
      }
      if (act === 'svc-debug') {
        const label = btn.dataset.label;
        const res = await rpc('service_logs', { label });
        await sendToChat(`排障 ${label}`, `@@Harness产品经理 后台服务 ${label} 出现异常退出，请根据末尾日志定位修复：\n\n${((res && res.logs) || '无日志输出').slice(-2500)}`);
        return;
      }
      if (act === 'open-new-idea') { state.modal = { type: 'new-idea' }; render(); return; }
      if (act === 'submit-idea') {
        if (!state.modal || state.modal.submitting) return;
        const fitEl = root.querySelector('#i-fit');
        const payload = {
          title: (root.querySelector('#i-title')?.value || '').trim(),
          mechanism: root.querySelector('#i-mech')?.value || '',
          fit: window.HarnessUI ? window.HarnessUI.getSelectValue(fitEl) : (fitEl?.value || ''),
        };
        if (!payload.title) { state.modal.draft = payload; state.modal.error = '灵感主题不能为空'; render(); return; }
        state.modal.draft = payload; state.modal.error = ''; state.modal.submitting = true; render();
        const res = await rpc('idea_create', payload);
        if (res && res.ok) { state.data.board = res.board; state.modal = null; showToast(`已记录 ${res.code} 到灵感池`); }
        else { if (state.modal) { state.modal.submitting = false; state.modal.error = (res && res.error) || '写入失败'; } render(); }
        return;
      }
      if (act === 'promote-idea') {
        const payload = { record_id: btn.dataset.rid, code: btn.dataset.code, title: btn.dataset.title, mechanism: btn.dataset.mech };
        openConfirmModal(`将 ${payload.code} 转为需求`, '将在飞书改进看板中新建待处理需求，并把该灵感标记为「已转Issue」。', async () => {
          const res = await rpc('idea_promote', payload);
          if (res && res.ok) { state.data.board = res.board; showToast(`已转为 ${res.code}`); }
          else showToast((res && res.error) || '转化失败');
        });
        return;
      }
      if (act === 'chat-idea') {
        await sendToChat(`讨论灵感：${btn.dataset.title}`, `@@Harness产品经理 请帮我评估这个灵感值不值得引入当前 Harness：「${btn.dataset.title}」\n要点：${btn.dataset.mech}`);
        return;
      }
      if (act === 'delete-idea') {
        const rid = btn.dataset.rid, code = btn.dataset.code, title = btn.dataset.title;
        openConfirmModal(`确认删除 ${code}`, `将从飞书多维表永久删除「${title}」，删除后不可恢复。`, async () => {
          const res = await rpc('idea_delete', { record_id: rid });
          if (res && res.ok) { state.data.board = res.board; showToast(`已删除 ${code}`); }
          else showToast((res && res.error) || '删除失败');
        });
        return;
      }
      if (act === 'open-research') {
        await sendToChat('Harness 外部玩法调研', '@@Harness产品经理 我想调研一个新的 Harness 玩法，请先问我这次想调研哪个主题，调研完直接写入灵感池。');
        return;
      }
      if (act === 'loop-toggle-min') {
        const targetMin = Number(btn.dataset.min || 0);
        state.loopMinCount = state.loopMinCount === targetMin ? 0 : targetMin;
        render();
        return;
      }
      if (act === 'loop-open-new') {
        state.modal = { type: 'new-loop-run', prefill: { session_id: btn.dataset.sid || '', sample_name: btn.dataset.sample || '' } };
        render();
        return;
      }
      if (act === 'submit-loop-run') {
        if (!state.modal || state.modal.submitting) return;
        const lrTypeEl = root.querySelector('#lr-type');
        const payload = {
          test_type: (window.HarnessUI ? window.HarnessUI.getSelectValue(lrTypeEl) : lrTypeEl?.value) || 'context-xray',
          session_id: root.querySelector('#lr-sid')?.value || '',
          sample_name: root.querySelector('#lr-sample')?.value || '',
          scenario_tag: root.querySelector('#lr-scenario')?.value || '',
          core_finding: (root.querySelector('#lr-finding')?.value || '').trim(),
          distractors: root.querySelector('#lr-distractors')?.value || '',
          suggestions: root.querySelector('#lr-suggestions')?.value || '',
        };
        if (!payload.core_finding) { state.modal.draft = payload; state.modal.error = '请填写一句话核心发现'; render(); return; }
        state.modal.draft = payload; state.modal.error = ''; state.modal.submitting = true; render();
        const res = await rpc('loop_record', payload);
        if (res && res.ok) {
          if (state.data) state.data.loop = res.loop;
          state.modal = null; state.view = 'xray'; state.xraySub = 'loop';
          showToast(`已沉淀 ${res.run_id}（新增 ${(res.created_suggestions || []).length} 条 / 归并 ${(res.merged_suggestions || []).length} 条）`);
        } else { if (state.modal) { state.modal.submitting = false; state.modal.error = (res && res.error) || '写入失败'; } render(); }
        return;
      }
      if (act === 'loop-view-digest') {
        const dig = (state.data && state.data.loop && state.data.loop.digest) || '暂无摘要';
        openOutputModal('测试观察池浓缩摘要（~/.system-control/lab/digest.md）', dig, `@@Harness产品经理 这是目前积累的测试沉淀摘要，请挑出值得本轮集中修改的高频共性项：\n\n${dig}`);
        return;
      }
      if (act === 'loop-chat-review') {
        const dig = (state.data && state.data.loop && state.data.loop.digest) || '';
        await sendToChat('集中评估测试沉淀优化项', `@@Harness产品经理 请根据以下测试沉淀摘要，区分单次偶发与高频共性，排一个集中优化顺序：\n\n${dig}`);
        return;
      }
      if (act === 'loop-set-status') {
        const res = await rpc('loop_status', { id: btn.dataset.id, status: btn.dataset.next });
        if (res && res.ok) { if (state.data) state.data.loop = res.loop; showToast(`已更新 ${btn.dataset.id} 状态`); }
        else showToast((res && res.error) || '更新失败');
        render();
        return;
      }
      if (act === 'loop-promote') {
        const sid = btn.dataset.id, title = btn.dataset.title;
        openConfirmModal(`将 ${sid} 转为需求`, `将把「${title}」连同印证记录写入飞书改进看板，确认继续吗？`, async () => {
          const res = await rpc('loop_promote', { id: sid });
          if (res && res.ok) {
            if (state.data) { state.data.loop = res.loop; if (res.board) state.data.board = res.board; }
            showToast(`已转为 ${res.issue_code}`);
          } else showToast((res && res.error) || '转化失败');
        });
        return;
      }
      if (act === 'loop-delete-run') {
        const rid = btn.dataset.id, title = btn.dataset.title;
        openConfirmModal(`删除测试记录 ${rid}`, `将删除「${title}」并重算关联建议印证次数，确认继续吗？`, async () => {
          const res = await rpc('loop_delete_run', { id: rid });
          if (res && res.ok) { if (state.data) state.data.loop = res.loop; showToast(`已删除 ${rid}`); }
          else showToast((res && res.error) || '删除失败');
        });
        return;
      }
      if (act === 'confirm-ok' && state.modal && state.modal.onConfirm) {
        const fn = state.modal.onConfirm;
        state.modal = null; render(); await fn(); render(); return;
      }
      if (act === 'modal-send-chat' && state.modal && state.modal.extraPrompt) {
        const p = state.modal.extraPrompt, t = state.modal.title;
        state.modal = null; render(); await sendToChat(t, p);
      }
    });

    /* ─────────── 无遮罩点击外部关闭（不误关宿主按钮/小熊/行囊/弹窗） ─────────── */
    function isProtectedExternalTarget(path) {
      for (const node of path) {
        if (!node || node === window || node === document) continue;
        if (node === root || node === mount || (hostEl && node === hostEl)) return true;
        if (node.nodeType === 1) {
          const tid = node.getAttribute?.('data-testid') || '';
          if (tid === navTestId) return true;
          const id = String(node.id || '').toLowerCase();
          if (id.includes('praise-me') || id.includes('praiseme') || id.includes('mind-pack') || id.includes('mindpack')) return true;
          const pluginAttr = String(node.getAttribute?.('data-plugin') || '').toLowerCase();
          if (pluginAttr === 'praise-me' || pluginAttr === 'mind-pack') return true;
        }
      }
      return false;
    }

    // 快照、换肤和提示都会替换整个面板。只有 root 可以跨渲染持有指针。
    let drag = null;
    let frameTimer = null;
    let releaseTimer = null;
    function applyGeometry(g = resolveHcGeom()) {
      const shell = root.querySelector('.hc-shell.popover');
      if (!shell) return;
      if (window.HarnessLayout && typeof window.HarnessLayout.applyAdaptiveGeom === 'function') {
        window.HarnessLayout.applyAdaptiveGeom(shell, g);
        return;
      }
      shell.style.left = `${g.left}px`;
      shell.style.top = `${g.top}px`;
      shell.style.width = `${g.w}px`;
      if (g.autoHeight) {
        shell.setAttribute('data-auto-height', '1');
        shell.style.height = 'auto';
        shell.style.maxHeight = `${g.maxH}px`;
        shell.style.minHeight = g.minAutoH ? `${g.minAutoH}px` : '';
      } else {
        shell.removeAttribute('data-auto-height');
        shell.style.height = `${g.h}px`;
        shell.style.maxHeight = g.maxH ? `${g.maxH}px` : '';
        shell.style.minHeight = '';
      }
    }

    function endDrag(e) {
      if (!drag || (e && e.pointerId !== drag.id)) return;
      const { id, events } = drag;
      drag = null;
      events.abort();
      if (id != null && root.hasPointerCapture?.(id)) root.releasePointerCapture(id);
      if (state.geom) saveHcGeom(state.geom);
      // 无指针捕获时，在面板外松手可能紧跟一次落在 body 上的 click。
      if (e?.type === 'mouseup' || e?.type === 'pointerup') {
        releaseTimer = setTimeout(() => { releaseTimer = null; }, 0);
      }
    }

    function moveDrag(e) {
      if (!drag || e.pointerId !== drag.id) return;
      const { dir, rect, x, y } = drag;
      const dx = e.clientX - x, dy = e.clientY - y;
      const prevManualH = Boolean(state.geom?.manualH);
      const g = { w: rect.width, h: rect.height, left: rect.left, top: rect.top, manualH: prevManualH };
      if (dir === 'move') {
        g.left += dx;
        g.top += dy;
      } else {
        if (dir.includes('e')) g.w = Math.min(g.w + dx, window.innerWidth - g.left - 12);
        if (dir.includes('s')) {
          g.h = Math.min(g.h + dy, window.innerHeight - g.top - 12);
          g.manualH = true;
        }
      }
      state.geom = resolveHcGeom(g);
      applyGeometry(state.geom);
    }

    function onWindowPress(e) {
      if (!state.open || state.modal || drag) return;
      if (e.type === 'click' && releaseTimer != null) return;
      const path = e.composedPath();
      if (!isProtectedExternalTarget(path)) {
        api.close();
        return;
      }
      if (e.type === 'click' || e.button !== 0 || !path.includes(root)) return;
      const target = path[0];
      const handle = target.closest?.('[data-hc-rz]');
      const bar = target.closest?.('[data-hc-drag]');
      if (!handle && (!bar || target.closest('button, input, select, textarea, a'))) return;

      e.preventDefault();
      e.stopPropagation();
      const events = new AbortController();
      const options = { capture: true, signal: events.signal };
      const rect = root.querySelector('.hc-shell.popover').getBoundingClientRect();
      drag = { dir: handle?.dataset.hcRz || 'move', rect, x: e.clientX, y: e.clientY, id: e.pointerId, events };
      const family = e.type === 'pointerdown' ? 'pointer' : 'mouse';
      window.addEventListener(family + 'move', moveDrag, options);
      window.addEventListener(family + 'up', endDrag, options);
      if (family === 'pointer') {
        window.addEventListener('pointercancel', endDrag, options);
        root.addEventListener('lostpointercapture', endDrag, options);
        // 宿主转发的事件可能没有活动指针，此时仍可在窗口内继续拖动。
        try { root.setPointerCapture(e.pointerId); } catch {}
      }
    }

    function onWindowBlur() {
      endDrag();
      clearTimeout(frameTimer);
      // 点击嵌入页时父文档收不到按下事件，焦点在 blur 之后才切到嵌入页。
      frameTimer = setTimeout(() => {
        const active = document.activeElement;
        if (state.open && !state.modal && document.hasFocus() && active?.matches('iframe, webview')
          && !isProtectedExternalTarget([active])) api.close();
      }, 0);
    }

    function resetGeometry(e) {
      if (!e.target.closest('[data-hc-drag]') || e.target.closest('button, input, select, textarea, a')) return;
      state.geom = null;
      try { localStorage.removeItem(HC_GEOM_KEY); } catch {}
      showToast('已恢复默认窗口大小与位置');
    }

    /* ─────────── 4 层 Esc 消费：弹窗 → 菜单/气泡 → 二级页回首页 → 关闭浮窗 ─────────── */
    function onGlobalKeydown(e) {
      if (!state.open || e.key !== 'Escape') return;
      if (state.modal) {
        e.preventDefault();
        e.stopPropagation();
        if (!state.modal.submitting) {
          state.modal = null;
          render();
        }
        return;
      }
      if (state.openMenuKey || state.settingsOpen || state.skinMenuOpen) {
        e.preventDefault();
        e.stopPropagation();
        state.openMenuKey = '';
        state.settingsOpen = false;
        state.skinMenuOpen = false;
        state.skinDrop = '';
        render();
        return;
      }
      if (state.view !== 'home') {
        e.preventDefault();
        e.stopPropagation();
        state.view = 'home';
        render({ resetScroll: true });
        return;
      }
      if (!standalone) {
        e.preventDefault();
        e.stopPropagation();
        api.close();
      }
    }

    /* ─────────── 跨插件换肤事件实时同步 ─────────── */
    function onPaletteChange(e) {
      if (e?.detail?.source === 'theme-bus') return;
      const mode = e?.detail?.mode;
      if (!mode) return;
      if (window.HarnessThemeBus) {
        window.HarnessThemeBus.setGlobal({ family: 'suite', variant: normalizePaletteMode(mode) }, { persist: false, clearOverrides: false });
      }
      if (applyPaletteMode(mode, { broadcast: false, persist: false })) {
        render();
      }
    }

    let lastAutoRefreshAt = 0;
    function autoRefreshOnResume() {
      if (!state.open || state.loading || state.modal) return;
      const now = Date.now();
      if (now - lastAutoRefreshAt < 3000) return;
      lastAutoRefreshAt = now;
      loadSnapshot(false);
      if (state.view === 'xray') loadXraySessions();
      else if (state.view === 'files' && state.filesSub === 'skills') loadSkillsInventory(false);
    }

    function onVisibilityChange() {
      if (document.visibilityState === 'visible') autoRefreshOnResume();
    }

    const mediaQuery = standalone && window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : null;
    function onMediaChange() {
      state.hostSkin = detectSystemSkin();
      if (state.paletteMode === 'auto') {
        const next = resolveEffectivePalette('auto', state.hostSkin);
        if (state.palette !== next) {
          state.palette = next;
          if (standalone) document.documentElement.setAttribute('data-palette', next);
          render();
        }
      }
    }

    const api = {
      isOpen: () => state.open,
      open: () => {
        state.open = true;
        state.geom = null;
        state.view = 'home';
        state.openMenuKey = '';
        state.settingsOpen = false;
        state.skinMenuOpen = false;
        state.skinDrop = '';
        state.modal = null;
        if (onOpenChange) onOpenChange(true);
        render();
        lastAutoRefreshAt = Date.now();
        loadSnapshot(false);
      },
      close: () => {
        if (standalone) return;
        endDrag();
        clearTimeout(frameTimer);
        state.open = false;
        state.openMenuKey = '';
        state.settingsOpen = false;
        state.skinMenuOpen = false;
        state.skinDrop = '';
        if (window.__mindPack?.close) window.__mindPack.close();
        if (window.__praiseMe?.close) window.__praiseMe.close();
        if (onOpenChange) onOpenChange(false);
        render();
      },
      toggle: () => { if (state.open) api.close(); else api.open(); },
      syncHostTheme: (skin) => {
        const nextHost = skin === 'night' ? 'night' : 'her';
        state.hostSkin = nextHost;
        if (window.HarnessThemeBus) {
          window.HarnessThemeBus.setHostDarkHint(nextHost === 'night');
          applyThemeAttributes();
          return;
        }
        if (state.paletteMode === 'auto') {
          const next = resolveEffectivePalette('auto', nextHost);
          if (state.palette !== next) {
            state.palette = next;
            render();
          }
        }
      },
      syncTheme: () => {
        applyThemeAttributes();
        if (state.open) render();
      },
      destroy: () => {
        if (unsubThemeBus) { try { unsubThemeBus(); } catch {} unsubThemeBus = null; }
        endDrag();
        clearTimeout(frameTimer);
        clearTimeout(releaseTimer);
        popoverEvents.abort();
        window.removeEventListener('keydown', onGlobalKeydown, true);
        window.removeEventListener('harness:palette-change', onPaletteChange);
        document.removeEventListener('visibilitychange', onVisibilityChange);
        window.removeEventListener('focus', autoRefreshOnResume);
        if (mediaQuery && mediaQuery.removeEventListener) {
          mediaQuery.removeEventListener('change', onMediaChange);
        }
        clearTimeout(toastTimer);
        if (state.localSearchTimer) {
          clearTimeout(state.localSearchTimer);
          state.localSearchTimer = null;
        }
      },
    };

    const popoverEvents = new AbortController();
    if (!standalone) {
      const options = { capture: true, signal: popoverEvents.signal };
      // 宿主可能只转发鼠标事件。一次手势只由最先到达的事件启动。
      for (const type of ['pointerdown', 'mousedown', 'click']) {
        window.addEventListener(type, onWindowPress, options);
      }
      window.addEventListener('blur', onWindowBlur, { signal: popoverEvents.signal });
      window.addEventListener('resize', () => applyGeometry(), options);
      root.addEventListener('dblclick', resetGeometry, options);
    }
    window.addEventListener('keydown', onGlobalKeydown, true);
    window.addEventListener('harness:palette-change', onPaletteChange);
    document.addEventListener('visibilitychange', onVisibilityChange);
    window.addEventListener('focus', autoRefreshOnResume);
    if (mediaQuery && mediaQuery.addEventListener) {
      mediaQuery.addEventListener('change', onMediaChange);
    }

    render();
    if (standalone) loadSnapshot(false);
    return api;
  };
})();
