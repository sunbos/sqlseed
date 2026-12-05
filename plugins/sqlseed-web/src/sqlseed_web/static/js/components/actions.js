import { cycleFocus } from '../workbench/focus.js';
import { h } from '../api.js';
import { lockPageScroll } from '../workbench/scroll-lock.js';
import { tr } from '../i18n.js';

let _uiActiveModalClose = null;

function _uiIconPaths() {
  return {
    sparkles: 'm12 3 2.5 6.5L21 12l-6.5 2.5L12 21l-2.5-6.5L3 12l6.5-2.5ZM20 2v4m-2-2h4',
    schema: 'M12 7v5M5.5 17v-5h13v5',
    check: 'm3 6 2 2 4-4M12 6h9M3 13h3m6 0h9M3 20h3m6 0h9',
    fields: 'M3 9h18M9 9v11M3 14h18',
    save: 'M4 3h13l4 4v14H3V3zM7 3v6h10V3M7 21v-8h10v8',
    folder: 'M3 7V5a2 2 0 0 1 2-2h5l3 4h6a2 2 0 0 1 2 2v2M3 7v12a2 2 0 0 0 2 2h13l4-10H6L3 19',
    relations: 'M8 12h4M12 5v14M12 5h4M12 19h4',
    download: 'M12 3v12m-5-5 5 5 5-5M4 16v5h16v-5',
    upload: 'M12 16V4m-5 5 5-5 5 5M4 16v5h16v-5',
    code: 'm8 6-6 6 6 6m8-12 6 6-6 6m-3-14-2 16',
    copy: 'M8 8V5a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2h-3M5 8h9a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-9a2 2 0 0 1 2-2Z',
    refresh: 'M3 11a9 9 0 0 1 15.4-6.4L21 7M21 3v4h-4M21 13a9 9 0 0 1-15.4 6.4L3 17M3 21v-4h4',
    database: 'M4 5v7c0 4 16 4 16 0V5M4 12v7c0 4 16 4 16 0',
    link: 'm10 13 4-4m-6 7-1 1a4 4 0 0 1-6-6l4-4a4 4 0 0 1 6 0m2 0 1-1a4 4 0 0 1 6 6l-4 4a4 4 0 0 1-6 0',
    search: 'm15 15 5 5',
    arrow: 'M3 12h17m-5-5 5 5-5 5',
    edit: 'm15 4 5 5M4 20l5-1L21 7l-5-5L4 14Z',
    reset: 'M3 4v6h6M3 10a9 9 0 1 1 .6 7M12 7v5l3 2',
    sliders: 'M4 6h6m4 0h6M4 12h10m4 0h2M4 18h2m4 0h10M10 3v6m4 0v6M6 15v6',
    workbench: 'M9 3v18M3 9h6',
    layers: 'm12 3 9 5-9 5-9-5zM3 12l9 5 9-5M3 16l9 5 9-5',
    clock: 'M12 7v5l3 2',
    eye: 'M2 12s4-6 10-6 10 6 10 6-4 6-10 6S2 12 2 12Z',
    close: 'm6 6 12 12M18 6 6 18',
    tick: 'm4 12 5 5L20 6',
    chevron: 'm6 9 6 6 6-6',
    shield: 'M12 3 4 6v5c0 5 3 8 8 10 5-2 8-5 8-10V6zM8 12l3 3 5-6',
    sun: 'M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M5 19l1.5-1.5m11-11L19 5',
    moon: 'M19.8 15.1A8.8 8.8 0 0 1 8.9 4.2a8.8 8.8 0 1 0 10.9 10.9Z'
  };
}

function _uiAppendShapes(svg, tag, specs) {
  for (const attrs of specs) {
    const element = document.createElementNS('http://www.w3.org/2000/svg', tag);
    for (const [key, value] of Object.entries(attrs)) {
      element.setAttribute(key, value);
    }
    svg.append(element);
  }
}

/** Render a shared decorative SVG icon (`aria-hidden="true"`). */
export function icon(name) {
  const paths = _uiIconPaths();
  name = {
    checklist: 'check',
    table: 'fields',
    db: 'database',
    settings: 'sliders',
    grid: 'workbench',
    mark: 'shield'
  }[name] || name;
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  for (const [key, value] of Object.entries({
    class: 'icon',
    viewBox: '0 0 24 24',
    width: 16,
    height: 16,
    fill: 'none',
    stroke: 'currentColor',
    'stroke-width': 1.5,
    'stroke-linecap': 'round',
    'stroke-linejoin': 'round',
    'aria-hidden': 'true'
  })) {
    svg.setAttribute(key, value);
  }
  if (name === 'derive') {
    const textNode = document.createElementNS('http://www.w3.org/2000/svg', 'text');
    for (const [key, value] of Object.entries({
      x: 2,
      y: 18,
      fill: 'currentColor',
      stroke: 'none',
      'font-family': 'Georgia,serif',
      'font-style': 'italic',
      'font-size': 20
    })) {
      textNode.setAttribute(key, value);
    }
    textNode.textContent = 'ƒx';
    svg.append(textNode);
    return svg;
  }
  const rects = {
    schema: [[8, 2, 8, 5, 1], [2, 17, 7, 5, 1], [15, 17, 7, 5, 1]],
    fields: [[3, 4, 18, 16, 2]],
    workbench: [[3, 3, 18, 18, 3]],
    relations: [[2, 9, 6, 6, 1.5], [16, 2, 6, 6, 1.5], [16, 16, 6, 6, 1.5]]
  }[name];
  if (rects) {
    _uiAppendShapes(svg, 'rect', rects.map(([x, y, width, height, rx]) => ({ x, y, width, height, rx })));
  }
  const circles = {
    clock: [{ cx: 12, cy: 12, r: 8 }],
    eye: [{ cx: 12, cy: 12, r: 2.5 }],
    search: [{ cx: 10, cy: 10, r: 6 }],
    sun: [{ cx: 12, cy: 12, r: 4 }]
  }[name];
  if (circles) {
    _uiAppendShapes(svg, 'circle', circles);
  }
  if (name === 'database') {
    _uiAppendShapes(svg, 'ellipse', [{ cx: 12, cy: 5, rx: 8, ry: 3 }]);
  }
  _uiAppendShapes(svg, 'path', [{
    d: paths[name] || paths.fields,
    ...(name === 'link' ? { transform: 'translate(1 0)' } : {})
  }]);
  return svg;
}

/** Build the sqlseed leaf-sprout-on-table brand mark SVG element. */
export function brandMark(className = 'brand-mark') {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('class', className);
  svg.setAttribute('viewBox', '0 0 32 32');
  svg.setAttribute('aria-hidden', 'true');
  _uiAppendShapes(svg, 'rect', [{ x: 3, y: 12, width: 26, height: 17, rx: 4, fill: 'none', stroke: 'currentColor', 'stroke-width': 2 }]);
  _uiAppendShapes(svg, 'path', [
    { d: 'M4 20h24M11 13v15', fill: 'none', stroke: 'currentColor', 'stroke-width': 1.6, opacity: '.55' },
    { d: 'M18 13V9', fill: 'none', stroke: 'currentColor', 'stroke-width': 2 },
    { d: 'M18 10C11 10 11 3 11 3c7 0 8 4 7 7Z', fill: 'currentColor', opacity: '.55' },
    { d: 'M18 8c0-6 8-7 8-7 0 6-3 9-8 7Z', fill: 'currentColor' }
  ]);
  return svg;
}

/**
 * Mirror touch/pen press state onto `[data-wb-pressed]` so mobile browsers show
 * immediate active feedback without sticky `:hover`, canceling if the finger
 * slides off the control.
 */
export function trackPressState({
  document: doc = document,
  window: win = typeof window !== 'undefined' ? window : null,
  selector = 'button:enabled, a[href], summary'
} = {}) {
  if (!doc || typeof doc.addEventListener !== 'function') {
    return { clear() {}, destroy() {} };
  }
  let contact = null;
  let destroyed = false;

  function clear() {
    if (!contact) {
      return;
    }
    contact.control.removeAttribute('data-wb-pressed');
    contact = null;
  }

  function onPointerDown(event) {
    if (destroyed || !event.isPrimary || event.button !== 0) {
      return;
    }
    const direct = event.pointerType === 'touch' || event.pointerType === 'pen';
    doc.documentElement?.toggleAttribute?.('data-wb-direct', direct);
    if (!direct) {
      return;
    }
    const control = event.target?.closest?.(selector);
    if (control) {
      clear();
      contact = { id: event.pointerId, control };
      control.setAttribute('data-wb-pressed', '');
    }
  }

  function onPointerMove(event) {
    if (destroyed) {
      return;
    }
    if (event.pointerType === 'mouse') {
      doc.documentElement?.removeAttribute?.('data-wb-direct');
    }
    if (!contact || event.pointerId !== contact.id) {
      return;
    }
    if (typeof doc.elementFromPoint !== 'function') {
      return;
    }
    const hit = doc.elementFromPoint(event.clientX, event.clientY);
    contact.control.toggleAttribute('data-wb-pressed', Boolean(hit && contact.control.contains(hit)));
  }

  function onRelease(event) {
    if (!contact || (event.pointerId !== undefined && event.pointerId !== contact.id)) {
      return;
    }
    clear();
  }

  const releaseEvents = ['pointerup', 'pointercancel', 'lostpointercapture'];
  doc.addEventListener('pointerdown', onPointerDown, { passive: true });
  doc.addEventListener('pointermove', onPointerMove, { passive: true });
  for (const name of releaseEvents) {
    doc.addEventListener(name, onRelease, true);
  }
  win?.addEventListener?.('blur', clear);
  win?.addEventListener?.('pagehide', clear);

  return {
    clear,
    destroy() {
      if (destroyed) {
        return;
      }
      destroyed = true;
      clear();
      doc.documentElement?.removeAttribute?.('data-wb-direct');
      doc.removeEventListener('pointerdown', onPointerDown, { passive: true });
      doc.removeEventListener('pointermove', onPointerMove, { passive: true });
      for (const name of releaseEvents) {
        doc.removeEventListener(name, onRelease, true);
      }
      win?.removeEventListener?.('blur', clear);
      win?.removeEventListener?.('pagehide', clear);
    }
  };
}

/**
 * Create a themed button primitive supporting `primary`, `small`, `danger`,
 * `text`, and `plain` (semantic unstyled `.wb-button` only) variants.
 */
export function button(label, action, {
  glyph,
  primary = false,
  small = false,
  danger = false,
  text = false,
  plain = false,
  class: extraClass = '',
  ...attrs
} = {}) {
  let baseClass;
  if (plain) {
    baseClass = 'wb-button';
  } else {
    baseClass = `btn wb-button${primary ? ' primary wb-primary' : ''}${small ? ' small wb-small' : ''}${danger ? ' danger wb-danger' : ''}${text ? ' text wb-text' : ''}`;
  }
  if (action?.databaseAction) {
    attrs['data-db-action'] = '';
  }
  return h('button', {
    type: 'button',
    class: `${baseClass}${extraClass ? ' ' + extraClass : ''}`,
    onclick: action,
    ...attrs
  }, glyph ? icon(glyph) : null, label);
}

/**
 * Build a grouped row of action buttons (e.g. form footer or dialog action bar),
 * optionally equal-width via `.wb-actions-equal`.
 */
export function createActionGroup(items = [], {
  equal = false,
  label = null,
  role = 'group',
  class: extraClass = ''
} = {}) {
  const nodes = items.filter(Boolean).map(item => {
    if (item.nodeType) {
      return item;
    }
    const { label: itemLabel, action, ...options } = item;
    return button(itemLabel, action, options);
  });
  return h('div', {
    class: `wb-actions${equal ? ' wb-actions-equal' : ''}${extraClass ? ' ' + extraClass : ''}`,
    role,
    ...(label ? { 'aria-label': label } : {})
  }, ...nodes);
}

/** Build an explicit secondary/primary (or cancel/danger) paired action bar. */
export function pairedActions(secondary, primary, options = {}) {
  return createActionGroup([secondary, primary], { equal: true, ...options });
}

function _uiSummaryOf(details) {
  return [...details.children].find(child => child.tagName === 'SUMMARY');
}

function _uiTabOrder(el) {
  return el.tabIndex ?? (el.getAttribute('tabindex') === null ? 0 : Number.parseInt(el.getAttribute('tabindex'), 10));
}

function _uiAncestorBlocksFocus(ancestor, el) {
  if (ancestor.hidden || ancestor.getAttribute('hidden') !== null || ancestor.inert || ancestor.getAttribute('inert') !== null) {
    return true;
  }
  if (ancestor.tagName === 'FIELDSET' && ancestor.disabled && ['BUTTON', 'INPUT', 'SELECT', 'TEXTAREA'].includes(el.tagName)
    && ![...ancestor.children].find(child => child.tagName === 'LEGEND')?.contains(el)) {
    return true;
  }
  if (ancestor.tagName === 'DETAILS' && !ancestor.open && !_uiSummaryOf(ancestor)?.contains(el)) {
    return true;
  }
  return typeof getComputedStyle === 'function' && getComputedStyle(ancestor).display === 'none';
}

/**
 * Open a single-exit modal or drawer (`dismiss: 'header' | 'footer'`), locking
 * background scroll, setting background `inert`, trapping Tab focus, and
 * optionally applying `.wb-actions-equal` to the footer action bar.
 */
export function modal(title, {
  onClose,
  wide = false,
  drawer = false,
  dismiss = 'header',
  equalActions = false,
  returnFocus = null
} = {}) {
  _uiActiveModalClose?.();
  let closed = false;
  const previous = document.activeElement;
  const unlockScroll = lockPageScroll();
  const background = [...document.body.children].map(element => ({
    element,
    inert: Boolean(element.inert)
  }));
  const body = h('div', {
      class: `${drawer ? 'drawer-body' : 'modal-body'} wb-modal-body`
    }),
    actions = h('div', {
      class: `${drawer ? 'drawer-footer' : 'modal-footer'} wb-modal-actions${equalActions ? ' wb-actions-equal' : ''}`
    });
  const close = () => {
    if (closed) {
      return;
    }
    closed = true;
    overlay.remove();
    document.removeEventListener('keydown', key);
    unlockScroll();
    for (const { element, inert } of background) {
      element.inert = inert;
    }
    if (_uiActiveModalClose === close) {
      _uiActiveModalClose = null;
    }
    onClose?.();
    const target = returnFocus ? returnFocus() : previous;
    if (target?.isConnected && !target.disabled) {
      target.focus?.({ preventScroll: true });
    }
  };
  const heading = h('h2', { tabindex: '-1' }, title);
  const header = h('header', {
    class: drawer ? 'drawer-head' : 'modal-head'
  }, heading, dismiss === 'header' ? h('button', {
    type: 'button',
    class: 'close',
    'aria-label': tr('common.close'),
    onclick: close
  }, '×') : null);
  const panel = h('section', {
    class: `${drawer ? 'drawer' : 'modal'} wb-modal${drawer ? ' wb-drawer' : ''}${wide ? ' modal-wide wb-modal-wide' : ''}`,
    role: 'dialog',
    'aria-modal': 'true',
    'aria-label': title
  }, header, body, actions);
  const overlay = h('div', {
    class: 'overlay open wb-overlay'
  }, panel);
  overlay.onclick = event => {
    if (event.target === overlay) {
      close();
    }
  };
  function canFocus(el) {
    if (el.disabled || el.type === 'hidden' || !Number.isFinite(_uiTabOrder(el)) || _uiTabOrder(el) < 0) {
      return false;
    }
    if (el.tagName === 'SUMMARY' && (el.parentElement?.tagName !== 'DETAILS' || _uiSummaryOf(el.parentElement) !== el)) {
      return false;
    }
    for (let ancestor = el; ancestor && ancestor !== overlay; ancestor = ancestor.parentElement) {
      if (_uiAncestorBlocksFocus(ancestor, el)) {
        return false;
      }
    }
    return typeof getComputedStyle !== 'function' || !['hidden', 'collapse'].includes(getComputedStyle(el).visibility);
  }
  function key(event) {
    if (event.key === 'Escape') {
      close();
    }
    if (event.key === 'Tab') {
      const controls = [...overlay.querySelectorAll('button,input,textarea,select,a[href],summary,[tabindex]')]
        .filter(canFocus).sort((a, b) => (_uiTabOrder(a) || Infinity) - (_uiTabOrder(b) || Infinity));
      cycleFocus(event, controls);
    }
  }
  for (const { element } of background) {
    element.inert = true;
  }
  document.body.append(overlay);
  document.addEventListener('keydown', key);
  (overlay.querySelector('button') || heading).focus({ preventScroll: true });
  _uiActiveModalClose = close;
  return {
    body,
    actions,
    close,
    el: panel,
    overlay,
    header
  };
}

/**
 * Create a self-contained search field with leading search icon, neutral
 * clear-text button (`wb-search-clear`), and Escape-to-clear keyboard behavior.
 */
export function createSearchControl({
  value = '',
  placeholder = '',
  ariaLabel = '',
  clearLabel = '清空搜索',
  class: extraClass = '',
  disabled = false,
  autocomplete = 'off',
  inputAttrs = {},
  onInput = null,
  onClear = null
} = {}) {
  const input = h('input', {
    type: 'search',
    value: String(value ?? ''),
    autocomplete,
    ...(placeholder ? { placeholder } : {}),
    ...(ariaLabel ? { 'aria-label': ariaLabel } : {}),
    ...(disabled ? { disabled: true } : {}),
    ...inputAttrs
  });
  input.value = String(value ?? '');

  const clearButton = h('button', {
    type: 'button',
    class: 'wb-search-clear',
    'aria-label': clearLabel
  }, icon('close'));

  const el = h('div', {
    class: `search${extraClass ? ' ' + extraClass : ''}`
  }, icon('search'), input, clearButton);

  let destroyed = false;

  function sync() {
    if (destroyed) {
      return;
    }
    const hasText = String(input.value ?? '') !== '';
    const isDisabled = Boolean(input.disabled);
    clearButton.hidden = !hasText || isDisabled;
    clearButton.disabled = isDisabled;
    el.classList.toggle('is-filled', hasText);
    el.classList.toggle('is-disabled', isDisabled);
  }

  function dispatchInput() {
    const evt = typeof Event === 'function'
      ? new Event('input', { bubbles: true })
      : { type: 'input', bubbles: true };
    input.dispatchEvent(evt);
  }

  function clearValue(event) {
    if (destroyed || input.disabled || String(input.value ?? '') === '') {
      return;
    }
    input.value = '';
    sync();
    dispatchInput();
    onClear?.(event);
    input.focus?.({ preventScroll: true });
  }

  const handleInput = event => {
    sync();
    onInput?.(String(input.value ?? ''), event);
  };

  const handleKeydown = event => {
    if (event.key === 'Escape' && !input.disabled && String(input.value ?? '') !== '') {
      event.preventDefault();
      event.stopPropagation?.();
      clearValue(event);
    }
  };

  const handleClearClick = event => {
    clearValue(event);
  };

  input.addEventListener('input', handleInput);
  input.addEventListener('keydown', handleKeydown);
  clearButton.addEventListener('click', handleClearClick);
  sync();

  return {
    el,
    input,
    clearButton,
    sync,
    getValue: () => String(input.value ?? ''),
    setValue(next) {
      input.value = String(next ?? '');
      sync();
    },
    setDisabled(flag) {
      input.disabled = Boolean(flag);
      sync();
    },
    destroy() {
      if (destroyed) {
        return;
      }
      destroyed = true;
      input.removeEventListener('input', handleInput);
      input.removeEventListener('keydown', handleKeydown);
      clearButton.removeEventListener('click', handleClearClick);
    }
  };
}
