// One delegate per window, including the open shadow roots of injected panels.
(function (win) {
  'use strict';
  if (!win.document || win.HarnessTips) return;
  const doc = win.document;
  let current = null;
  let portal;
  function hide() {
    if (!current) return;
    const { anchor, tip, previous } = current;
    current = null;
    tip.remove();
    if (previous === null) anchor.removeAttribute('aria-describedby');
    else anchor.setAttribute('aria-describedby', previous);
  }
  function show(anchor) {
    if (!anchor || anchor === current?.anchor) return;
    hide();
    const text = anchor.dataset.tip.trim();
    if (!text) return;
    const scope = anchor.getRootNode();
    let parent = scope === doc ? doc.body : scope;
    // Host navigation has no suite stylesheet. Keep its styles out of the host document.
    const studio = win.__HARNESS_STUDIO_BOOT__;
    if (studio?.tipCss && (scope === doc || scope.host?.id.startsWith('harness-studio-'))) {
      if (!portal?.host.isConnected) {
        const host = doc.createElement('div');
        doc.body.append(host);
        portal = host.attachShadow({ mode: 'open' });
        const style = doc.createElement('style');
        style.textContent = studio.tipCss;
        portal.append(style);
      }
      parent = portal;
    }
    const tip = doc.createElement('div');
    tip.id = 'harness-tooltip';
    tip.className = 'h-root h-glass h-glass--pop suite-tip';
    tip.setAttribute('role', 'tooltip');
    tip.textContent = text;
    const theme = anchor.closest('[data-palette]') || doc.documentElement;
    for (const name of ['palette', 'themeFamily', 'themeVariant', 'themeMode']) {
      if (theme.dataset[name]) tip.dataset[name] = theme.dataset[name];
    }
    if (!tip.dataset.palette) tip.dataset.palette = doc.documentElement.classList.contains('dark') ? 'night' : 'her';
    if (tip.showPopover) tip.popover = 'manual';
    win.HarnessTips.bind(scope);
    parent.append(tip);
    tip.showPopover?.();
    const a = anchor.getBoundingClientRect();
    const { width, height } = tip.getBoundingClientRect();
    const gap = 8;
    const clamp = (v, max) => Math.max(gap, Math.min(v, max - gap));
    const above = a.top - height - gap;
    const below = a.bottom + gap;
    let x = a.left + (a.width - width) / 2;
    let y = above >= gap ? above : below;
    if (y + height + gap > win.innerHeight) {
      x = a.right + width + 2 * gap <= win.innerWidth ? a.right + gap : a.left - width - gap;
      y = a.top + (a.height - height) / 2;
    }
    tip.style.left = clamp(x, win.innerWidth - width) + 'px';
    tip.style.top = clamp(y, win.innerHeight - height) + 'px';
    const previous = anchor.getAttribute('aria-describedby');
    anchor.setAttribute('aria-describedby', [previous, tip.id].filter(Boolean).join(' '));
    current = { anchor, tip, previous };
  }
  function enter(e) {
    const anchor = e.composedPath().find((el) => el.dataset?.tip);
    if (anchor) show(anchor);
  }
  function leave(e) {
    if (current && e.composedPath().includes(current.anchor) && !current.anchor.contains(e.relatedTarget)) hide();
  }
  for (const type of ['pointerdown', 'click', 'scroll', 'resize', 'blur']) win.addEventListener(type, hide, true);
  win.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' || !current) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    hide();
  }, true);
  const bound = new WeakSet();
  win.HarnessTips = {
    beforeRender(target) {
      if (current && target.contains(current.anchor)) hide();
    },
    bind(scope) {
      if (bound.has(scope)) return;
      bound.add(scope);
      // Moving between siblings in a shadow tree may never reach document.
      scope.addEventListener('pointerenter', (e) => {
        if (e.target.dataset?.tip) show(e.target);
      }, true);
      scope.addEventListener('pointerleave', (e) => {
        if (e.target === current?.anchor) hide();
      }, true);
      scope.addEventListener('pointerover', enter, true);
      scope.addEventListener('pointerout', leave, true);
      scope.addEventListener('focusin', enter, true);
      scope.addEventListener('focusout', leave, true);
      scope.addEventListener('scroll', hide, true);
    },
  };
  win.HarnessTips.bind(doc);
})(window);
