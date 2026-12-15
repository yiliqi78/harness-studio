/* Harness Studio · 通用纯 DOM UI 工具集（零原生选择框，兼容 Shadow DOM） */
(function (root) {
  'use strict';

  function esc(str) {
    return String(str == null ? '' : str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  const CHEV_SVG = '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg>';
  const CHECK_SVG = '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 6 9 17l-5-5"/></svg>';

  /**
   * 渲染纯 DOM 下拉框 HTML 字符串（适用于 Shadow DOM 与独立网页端）。
   * @param {object} opts
   * @param {string} opts.name        唯一标识（用于 data-hdd-name / data-hdd-toggle）
   * @param {string} opts.value       当前选中值
   * @param {string} [opts.label]     触发按钮展示文本（默认从选项中查找）
   * @param {Array<{value:string,label:string,sub?:string,swatch?:string}>} [opts.options]
   * @param {Array<{title:string,options:Array}>} [opts.groups]
   * @param {boolean} [opts.open]     是否展开
   * @param {boolean} [opts.flow]     菜单流式展开（不绝对定位，适合在已有弹窗菜单内部使用）
   * @param {boolean} [opts.sm]       紧凑尺寸
   * @param {boolean} [opts.up]       向上弹出
   * @param {boolean} [opts.disabled]
   * @param {string} [opts.extraClass]
   * @param {string} [opts.extraAttrs]
   * @param {string} [opts.ariaLabel]
   */
  function renderDropdown(opts) {
    const o = opts || {};
    const name = String(o.name || 'select');
    const curVal = String(o.value == null ? '' : o.value);
    const groups = Array.isArray(o.groups) && o.groups.length
      ? o.groups
      : [{ title: '', options: Array.isArray(o.options) ? o.options : [] }];

    let resolvedLabel = o.label;
    if (resolvedLabel == null || resolvedLabel === '') {
      for (const g of groups) {
        const hit = (g.options || []).find((it) => String(it.value) === curVal);
        if (hit) {
          resolvedLabel = hit.label;
          break;
        }
      }
      if (resolvedLabel == null) resolvedLabel = curVal;
    }

    const cls = [
      'h-dd',
      o.open ? 'is-open' : '',
      o.flow ? 'h-dd--flow' : '',
      o.sm ? 'h-dd--sm' : '',
      o.up ? 'h-dd--up' : '',
      o.inline ? 'h-dd--inline' : '',
      o.extraClass || '',
    ].filter(Boolean).join(' ');

    const listHtml = o.open
      ? `<div class="h-dd__list" role="listbox">${groups.map((g) => {
          const head = g.title ? `<div class="h-dd__grp">${esc(g.title)}</div>` : '';
          const rows = (g.options || []).map((it) => {
            const v = String(it.value);
            const active = v === curVal;
            const sw = it.swatch ? `<span class="h-dd__swatch" style="background:${esc(it.swatch)}"></span>` : '';
            const sub = it.sub ? `<span class="h-dd__opt-sub">${esc(it.sub)}</span>` : '';
            return `<button type="button" class="h-dd__opt${active ? ' is-on' : ''}" data-hdd-opt="${esc(name)}" data-hdd-val="${esc(v)}" role="option" aria-selected="${active ? 'true' : 'false'}">${sw}<span class="h-dd__opt-text">${esc(it.label)}${sub}</span>${active ? `<span class="h-dd__chk">${CHECK_SVG}</span>` : ''}</button>`;
          }).join('');
          return head + rows;
        }).join('')}</div>`
      : '';

    const disabledAttr = o.disabled ? ' disabled' : '';
    const extraAttrs = o.extraAttrs ? ' ' + o.extraAttrs : '';
    const aria = o.ariaLabel ? ` aria-label="${esc(o.ariaLabel)}"` : '';

    return `<div class="${cls}" data-hdd="${esc(name)}" data-value="${esc(curVal)}"${extraAttrs}><button type="button" class="h-dd__trigger" data-hdd-toggle="${esc(name)}" aria-expanded="${o.open ? 'true' : 'false'}" aria-haspopup="listbox"${aria}${disabledAttr}><span class="h-dd__label">${esc(resolvedLabel)}</span><span class="h-dd__chev">${CHEV_SVG}</span></button>${listHtml}</div>`;
  }

  /**
   * 无状态就地交互下拉框（用于不希望因为开合菜单而触发整页重绘的表单表单字段）。
   * 渲染时使用 renderSelectField({...})，并在容器上调用 enhanceSelectFields(scope, onChange)。
   */
  function renderSelectField(opts) {
    const o = opts || {};
    const idAttr = o.id ? ` id="${esc(o.id)}"` : '';
    const dataAttrs = o.dataAttrs ? ' ' + o.dataAttrs : '';
    const curVal = String(o.value == null ? '' : o.value);
    const items = Array.isArray(o.options) ? o.options : [];
    const hit = items.find((it) => String(it.value) === curVal) || items[0] || { value: curVal, label: curVal };
    const cls = [
      'h-dd',
      o.sm ? 'h-dd--sm' : '',
      o.inline ? 'h-dd--inline' : '',
      o.up ? 'h-dd--up' : '',
      o.extraClass || '',
    ].filter(Boolean).join(' ');
    const styleAttr = o.style ? ` style="${esc(o.style)}"` : '';
    const disabledAttr = o.disabled ? ' disabled' : '';

    const listHtml = items.map((it) => {
      const v = String(it.value);
      const active = v === String(hit.value);
      return `<button type="button" class="h-dd__opt${active ? ' is-on' : ''}" data-hsel-val="${esc(v)}" data-hsel-label="${esc(it.label)}" role="option" aria-selected="${active ? 'true' : 'false'}"><span class="h-dd__opt-text">${esc(it.label)}</span>${active ? `<span class="h-dd__chk">${CHECK_SVG}</span>` : ''}</button>`;
    }).join('');

    return `<div class="${cls}" data-hselect="1" data-value="${esc(hit.value)}"${idAttr}${dataAttrs}${styleAttr}><input type="hidden" data-hselect-input="1" value="${esc(hit.value)}"${o.inputName ? ` name="${esc(o.inputName)}"` : ''}${o.inputId ? ` id="${esc(o.inputId)}"` : ''}${disabledAttr} /><button type="button" class="h-dd__trigger" data-hselect-trigger="1" aria-expanded="false" aria-haspopup="listbox"${disabledAttr}><span class="h-dd__label" data-hselect-label="1">${esc(hit.label)}</span><span class="h-dd__chev">${CHEV_SVG}</span></button><div class="h-dd__list" data-hselect-list="1" role="listbox" hidden>${listHtml}</div></div>`;
  }

  function closeAllSelectFields(scope, exceptEl) {
    if (!scope || typeof scope.querySelectorAll !== 'function') return;
    scope.querySelectorAll('[data-hselect="1"].is-open').forEach((dd) => {
      if (dd === exceptEl) return;
      dd.classList.remove('is-open');
      const trig = dd.querySelector('[data-hselect-trigger="1"]');
      const list = dd.querySelector('[data-hselect-list="1"]');
      if (trig) trig.setAttribute('aria-expanded', 'false');
      if (list) list.hidden = true;
    });
  }

  function bindSelectFields(scope, onChange) {
    if (!scope || scope.__hSelectBound) return;
    scope.__hSelectBound = true;
    scope.addEventListener('click', (e) => {
      const target = e.target;
      if (!target || typeof target.closest !== 'function') return;
      const trig = target.closest('[data-hselect-trigger="1"]');
      if (trig) {
        const dd = trig.closest('[data-hselect="1"]');
        if (!dd) return;
        e.preventDefault();
        e.stopPropagation();
        const willOpen = !dd.classList.contains('is-open');
        closeAllSelectFields(scope, willOpen ? dd : null);
        dd.classList.toggle('is-open', willOpen);
        trig.setAttribute('aria-expanded', willOpen ? 'true' : 'false');
        const list = dd.querySelector('[data-hselect-list="1"]');
        if (list) list.hidden = !willOpen;
        return;
      }
      const opt = target.closest('[data-hsel-val]');
      if (opt) {
        const dd = opt.closest('[data-hselect="1"]');
        if (!dd) return;
        e.preventDefault();
        e.stopPropagation();
        const nextVal = opt.getAttribute('data-hsel-val') || '';
        const nextLabel = opt.getAttribute('data-hsel-label') || nextVal;
        const prevVal = dd.getAttribute('data-value') || '';
        dd.setAttribute('data-value', nextVal);
        const inp = dd.querySelector('[data-hselect-input="1"]');
        if (inp) inp.value = nextVal;
        const lbl = dd.querySelector('[data-hselect-label="1"]');
        if (lbl) lbl.textContent = nextLabel;
        dd.querySelectorAll('[data-hsel-val]').forEach((btn) => {
          const on = btn === opt;
          btn.classList.toggle('is-on', on);
          btn.setAttribute('aria-selected', on ? 'true' : 'false');
          const oldChk = btn.querySelector('.h-dd__chk');
          if (on && !oldChk) {
            const sp = document.createElement('span');
            sp.className = 'h-dd__chk';
            renderInto(sp, CHECK_SVG);
            btn.appendChild(sp);
          } else if (!on && oldChk) {
            oldChk.remove();
          }
        });
        closeAllSelectFields(scope, null);
        if (nextVal !== prevVal) {
          dd.dispatchEvent(new CustomEvent('hselect:change', { bubbles: true, detail: { value: nextVal, label: nextLabel, element: dd } }));
          if (inp) inp.dispatchEvent(new Event('change', { bubbles: true }));
          if (typeof onChange === 'function') onChange(nextVal, dd, nextLabel);
        }
        return;
      }
      if (!target.closest('[data-hselect="1"]')) {
        closeAllSelectFields(scope, null);
      }
    });
    scope.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') closeAllSelectFields(scope, null);
    });
  }

  function getSelectValue(el) {
    if (!el) return '';
    if (el.getAttribute && el.getAttribute('data-hselect') === '1') {
      return el.getAttribute('data-value') || el.querySelector('[data-hselect-input="1"]')?.value || '';
    }
    return el.value || '';
  }

  // Templates escape user data before rendering. Native sanitization keeps SVG,
  // form fields and data attributes while dropping executable markup.
  function renderInto(target, markup) {
    if (root.HarnessTips) root.HarnessTips.beforeRender(target);
    if (target.setHTML) {
      target.setHTML(markup, { sanitizer: {} });
      return;
    }
    const parsed = new DOMParser().parseFromString('<body>' + markup, 'text/html');
    for (const el of parsed.querySelectorAll('script, iframe, object, embed, base')) el.remove();
    for (const el of parsed.body.querySelectorAll('*')) {
      for (const attr of [...el.attributes]) {
        if (/^on/i.test(attr.name) || /^javascript:/i.test(attr.value.trim())) el.removeAttribute(attr.name);
      }
    }
    target.replaceChildren(...parsed.body.childNodes);
  }

  function mountHelpers(scope) {
    if (!scope) return;
    try { if (root.HIcons && typeof root.HIcons.mount === 'function') root.HIcons.mount(scope); } catch {}
    try { if (root.HKnot && typeof root.HKnot.mount === 'function') root.HKnot.mount(scope); } catch {}
    try { if (root.HLively && typeof root.HLively.mount === 'function') root.HLively.mount(scope); } catch {}
    root.HarnessTips?.bind(scope.getRootNode());
    bindSelectFields(scope);
  }

  const api = {
    esc,
    CHEV_SVG,
    CHECK_SVG,
    renderDropdown,
    renderSelectField,
    bindSelectFields,
    closeAllSelectFields,
    getSelectValue,
    renderInto,
    mountHelpers,
  };

  root.HarnessUI = api;
  root.HSelect = api;
})(typeof window !== 'undefined' ? window : globalThis);
