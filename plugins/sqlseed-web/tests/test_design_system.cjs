const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { Element, createDom, loadFrontend } = require('./frontend_helpers.cjs');

const staticRoot = path.join(__dirname, '../src/sqlseed_web/static');

function createDesignSystemHarness({ queryString = '' } = {}) {
  const document = createDom();
  const window = new Element('window');
  window.scrollY = 0;
  window.scrollTo = (_x, y) => { window.scrollY = Number(y) || 0; };
  window.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });

  const baseCreate = document.createElement.bind(document);
  document.createElement = tag => {
    const el = baseCreate(tag);
    el.offsetLeft = 0;
    el.offsetWidth = 76;
    el.offsetHeight = 56;
    el.clientWidth = 1040;
    el.clientHeight = 320;
    el.scrollHeight = 640;
    el.scrollWidth = 1040;
    el.scrollTop = 0;
    el.scrollLeft = 0;
    el.toggleAttribute = (name, force) => {
      const on = force === undefined ? el.getAttribute(name) === null : Boolean(force);
      if (on) el.setAttribute(name, '');
      else el.removeAttribute(name);
      return on;
    };
    const styleStore = {};
    el.style = new Proxy(styleStore, {
      get(target, prop) {
        if (prop === 'setProperty') return (k, v) => { target[k] = String(v); };
        if (prop === 'getPropertyValue') return k => target[k] ?? '';
        if (prop === 'removeProperty') return k => { delete target[k]; };
        return target[prop];
      },
      set(target, prop, value) {
        target[prop] = value;
        return true;
      }
    });
    el.focus = options => {
      document.activeElement = el;
      el.focusOptions = options;
    };
    Object.defineProperty(el, 'inert', {
      get: () => el.getAttribute('inert') !== null,
      set: value => (value ? el.setAttribute('inert', '') : el.removeAttribute('inert'))
    });
    const origDispatch = el.dispatchEvent.bind(el);
    el.dispatchEvent = async event => {
      const ev = typeof event === 'string' ? { type: event } : event;
      ev.target ||= el;
      ev.currentTarget = el;
      ev.stopPropagation ||= () => { ev._stopped = true; };
      ev.preventDefault ||= () => {};
      await origDispatch(ev);
      if (!ev._stopped && ['click', 'change', 'input'].includes(ev.type)) {
        let cur = el.parentNode;
        while (cur && cur !== document && !ev._stopped) {
          ev.currentTarget = cur;
          await cur['on' + ev.type]?.(ev);
          for (const cb of cur.listeners?.get(ev.type) || []) await cb(ev);
          cur = cur.parentNode;
        }
      }
    };
    el.hasPointerCapture = () => false;
    el.setPointerCapture = () => {};
    el.releasePointerCapture = () => {};
    if (tag === 'details') {
      Object.defineProperty(el, 'open', {
        get: () => el.getAttribute('open') !== null,
        set: value => (value ? el.setAttribute('open', '') : el.removeAttribute('open'))
      });
    }
    Object.defineProperty(el, 'hidden', {
      get: () => el.getAttribute('hidden') !== null,
      set: value => (value ? el.setAttribute('hidden', '') : el.removeAttribute('hidden'))
    });
    return el;
  };
  document.createElementNS = (_, tag) => document.createElement(tag);

  const body = document.createElement('body');
  body.id = 'design-system';
  body.className = 'wb-neutral ds-shell';
  const navRoot = document.createElement('div');
  navRoot.id = 'glass-nav-root';
  const main = document.createElement('main');
  main.id = 'app';
  const page = document.createElement('div');
  page.id = 'design-reference';
  main.append(page);
  body.append(navRoot, main);
  document.documentElement.replaceChildren(body);
  document.body = body;

  const timers = [];
  let nextId = 0;
  let storedTheme = 'light';
  let previewTheme = null;
  if (new URLSearchParams(queryString).get('theme') === 'dark') {
    previewTheme = 'dark';
    document.documentElement.dataset.theme = 'dark';
    window.__sqlseedThemePreview = 'dark';
  } else {
    document.documentElement.dataset.theme = 'light';
  }
  const location = {
    href: `http://127.0.0.1:8630/static/design-system.html${queryString}`,
    search: queryString,
    hash: ''
  };
  window.location = location;
  window.history = {
    state: null,
    replaceState: (_s, _t, nextHref) => { location.href = String(nextHref); }
  };
  window.sqlseedTheme = {
    get: () => ({ preference: storedTheme, resolved: storedTheme }),
    setPreference: next => {
      storedTheme = next === 'dark' ? 'dark' : 'light';
      document.documentElement.dataset.theme = storedTheme;
      window.dispatchEvent({ type: 'sqlseed:theme-changed', detail: { preference: next, resolved: storedTheme } });
      return { preference: next, resolved: storedTheme };
    }
  };
  if (previewTheme) {
    document.documentElement.dataset.theme = previewTheme;
  }

  class StubObserver {
    observe() {}
    disconnect() {}
  }

  const stubDropdown = ({ value = 'faker' } = {}) => {
    let val = value;
    const el = document.createElement('div');
    const btn = document.createElement('button');
    el.append(btn);
    return { el, get: () => val, set: next => { val = next; }, close() {}, destroy() {} };
  };

  const bindings = {
    document,
    window,
    location,
    URLSearchParams,
    MutationObserver: StubObserver,
    ResizeObserver: StubObserver,
    setTimeout: (callback, delay) => {
      const id = ++nextId;
      timers.push({ id, callback, delay });
      return id;
    },
    clearTimeout: id => {
      const idx = timers.findIndex(item => item.id === id);
      if (idx >= 0) timers.splice(idx, 1);
    },
    createDropdown: stubDropdown,
    createDatePicker: ({ value = '2026-09-26' } = {}) => stubDropdown({ value }),
    createSchemaGraph: () => ({
      toolbar: document.createElement('div'),
      el: document.createElement('div'),
      destroy() {}
    }),
    createThemeControl: () => {
      const el = document.createElement('div');
      el.append(document.createElement('button'));
      return { el, close() {}, destroy() {} };
    }
  };

  const ctx = loadFrontend('workbench/focus.js', bindings);
  const dsCode = fs.readFileSync(path.join(staticRoot, 'js/design-system.js'), 'utf8')
    .replace(/^import[\s\S]*?;\s*\n/gm, '')
    .replace(/^export /gm, '');
  vm.runInContext(dsCode, ctx, { filename: 'design-system.js' });

  return {
    document,
    window,
    body,
    navRoot,
    page,
    location,
    runTimers(delay) {
      for (let i = timers.length - 1; i >= 0; i--) {
        if (timers[i].delay === delay) {
          const [entry] = timers.splice(i, 1);
          entry.callback();
        }
      }
    }
  };
}

test('design-system.html and neutral CSS keep shared neutral architecture and zero forbidden branding', () => {
  const html = fs.readFileSync(path.join(staticRoot, 'design-system.html'), 'utf8');
  const neutralCss = fs.readFileSync(path.join(staticRoot, 'neutral-components.css'), 'utf8');
  const dsJs = fs.readFileSync(path.join(staticRoot, 'js/design-system.js'), 'utf8');

  assert.match(html, /<script src="\/static\/js\/theme\.js"><\/script>/);
  assert.match(html, /<script src="\/static\/js\/theme-preview\.js"><\/script>/);
  assert.match(html, /<link rel="stylesheet" href="\/static\/neutral-components\.css">/);
  assert.match(html, /class="wb-neutral ds-shell"/);
  assert.match(html, /id="glass-nav-root"/);
  assert.match(neutralCss, /:root\[data-theme='dark'\]:has\(\.wb-neutral\)/);
  assert.match(neutralCss, /--primary-surface:/);

  for (const content of [html, neutralCss, dsJs]) {
    assert.doesNotMatch(content, /\bcodex\b/i);
    assert.doesNotMatch(content, /\/api\//);
  }
});

test('design-system mounts glass header, sticky overlap bar, 3-layer scroll tracker, and resizable glass drawer', async () => {
  const { document, window, body, navRoot, page, location, runTimers } = createDesignSystemHarness({
    queryString: '?theme=dark'
  });
  try {
    assert.ok(navRoot.querySelector('.glass-nav'));
    assert.ok(navRoot.querySelector('.wordmark')?.querySelector('.brand-mark'));
    assert.ok(page.querySelector('#sticky-bar'));
    assert.ok(page.querySelector('#ds-sticky-bar'));
    assert.ok(page.querySelector('#ds-sticky-table')?.querySelector('tbody')?.querySelectorAll('tr').length === 16);

    // Selecting columns toggles sticky fields panel.
    const fieldsBtn = page.querySelector('.wb-fields-toggle');
    const fieldsPanel = page.querySelector('#ds-sticky-fields-panel');
    assert.equal(fieldsPanel.hidden, true);
    await fieldsBtn.click();
    assert.equal(fieldsPanel.hidden, false);

    // Three-layer exclusive scroll highlight and 700ms settle.
    const sandbox = page.querySelector('#ds-scroll-sandbox');
    const jsonPre = page.querySelector('#disclosure').querySelectorAll('pre')[2];
    sandbox.scrollTop = 48;
    await sandbox.dispatchEvent('scroll');
    assert.equal(body.getAttribute('data-scroll-active'), 'orders');
    assert.equal(sandbox.getAttribute('data-scrolling'), 'true');
    assert.equal(jsonPre.getAttribute('data-scrolling'), null);

    jsonPre.scrollTop = 30;
    await jsonPre.dispatchEvent('scroll');
    assert.equal(body.getAttribute('data-scroll-active'), 'json');
    assert.equal(jsonPre.getAttribute('data-scrolling'), 'true');
    assert.equal(sandbox.getAttribute('data-scrolling'), null);

    runTimers(700);
    assert.equal(body.getAttribute('data-scroll-active'), null);
    assert.equal(jsonPre.getAttribute('data-scrolling'), null);

    // Non-modal glass drawer toggles, switches tabs, and Escape closes + restores focus.
    const drawer = body.querySelector('#ds-glass-drawer');
    const drawerBtn = navRoot.querySelector('[data-action="glass-drawer"]');
    assert.ok(drawer);
    assert.equal(drawer.getAttribute('data-open'), 'false');
    await drawerBtn.click();
    assert.equal(drawer.getAttribute('data-open'), 'true');
    assert.equal(drawerBtn.getAttribute('aria-expanded'), 'true');

    const tokensTab = drawer.querySelector('#ds-tab-tokens');
    await tokensTab.click();
    assert.equal(tokensTab.getAttribute('aria-selected'), 'true');

    await document.dispatchEvent({ type: 'keydown', key: 'Escape', defaultPrevented: false, preventDefault() {} });
    assert.equal(drawer.getAttribute('data-open'), 'false');
    assert.equal(document.activeElement, drawerBtn);

    // Theme toggle clears ?theme=dark preview query parameter.
    assert.equal(document.documentElement.dataset.theme, 'dark');
    await navRoot.querySelector('.wb-theme-toggle').click();
    assert.equal(document.documentElement.dataset.theme, 'light');
    assert.equal(window.__sqlseedThemePreview, undefined);
    assert.equal(new URL(location.href).searchParams.get('theme'), null);
  } finally {
    await window.dispatchEvent({ type: 'pagehide', persisted: false });
  }
});

test('tab-motion skips segmented .field-tabs so no underline appears during drawer tab switches', () => {
  const dsCss = fs.readFileSync(path.join(staticRoot, 'neutral-components.css'), 'utf8');
  const tabMotion = fs.readFileSync(path.join(staticRoot, 'js/tab-motion.js'), 'utf8');
  assert.match(tabMotion, /field-tabs/);
  assert.match(dsCss, /\.wb-neutral \.field-tabs :is\(\.tab-motion-marker, \.tab-motion-surface\)\s*\{\s*display:\s*none;/);
});

test('neutral CSS and scrollbars enforce glass tiers, RT/@supports-not fallbacks, forced-colors disclosures, padding-box, and superellipse(1.25)', () => {
  const neutralCss = fs.readFileSync(path.join(staticRoot, 'neutral-components.css'), 'utf8');
  const scrollbarsCss = fs.readFileSync(path.join(staticRoot, 'scrollbars.css'), 'utf8');
  const dsCss = fs.readFileSync(path.join(staticRoot, 'design-system.css'), 'utf8');

  // Glass tier tokens and layering.
  assert.match(neutralCss, /--soft-fill:\s*rgb\(var\(--glass-rgb\)\s*\/\s*82%\);/);
  assert.match(neutralCss, /--soft-blur:\s*blur\(7px\);/);
  assert.match(neutralCss, /--wb-rail-glass:\s*rgb\(var\(--glass-rgb\)\s*\/\s*78%\);/);
  assert.match(neutralCss, /--wb-rail-blur:\s*blur\(13px\);/);
  assert.match(neutralCss, /--wb-drawer-glass:\s*rgb\(var\(--glass-rgb\)\s*\/\s*86%\);/);
  assert.match(neutralCss, /--glass-dialog:\s*rgb\(var\(--glass-rgb\)\s*\/\s*92%\);/);

  // @supports not + dark reduced-transparency fallbacks.
  assert.match(neutralCss, /@media \(prefers-reduced-transparency: reduce\)\s*\{[\s\S]*?:root:has\(\.wb-neutral\)[\s\S]*?:root\[data-theme='dark'\]:has\(\.wb-neutral\)\s*\{[\s\S]*?--wb-drawer-glass:\s*var\(--sheet\);[\s\S]*?--wb-disclosure-face:\s*#1c1c21;[\s\S]*?--wb-secondary-face:\s*#2d2e35;/);
  assert.match(neutralCss, /@supports not \(\(backdrop-filter: blur\(1px\)\) or \(-webkit-backdrop-filter: blur\(1px\)\)\)\s*\{[\s\S]*?:root:has\(\.wb-neutral\)[\s\S]*?:root\[data-theme='dark'\]:has\(\.wb-neutral\)\s*\{[\s\S]*?--wb-drawer-glass:\s*var\(--sheet\);[\s\S]*?--wb-disclosure-face:\s*#1c1c21;/);
  assert.match(neutralCss, /@media \(prefers-reduced-transparency: reduce\), \(forced-colors: active\)\s*\{[\s\S]*?\.wb-neutral \.dropdown-popup,[\s\S]*?background-color:\s*var\(--sheet\);[\s\S]*?backdrop-filter:\s*none;/);

  // Forced-colors disclosure card specificity + open bottom border.
  assert.match(neutralCss, /@media \(forced-colors: active\)\s*\{[\s\S]*?html \.wb-neutral details\.wb-disclosure-card > summary[\s\S]*?border:\s*0;[\s\S]*?html \.wb-neutral details\.wb-disclosure-card\[open\] > summary[\s\S]*?border-bottom:\s*1px solid ButtonText;/);

  // Input specificity for #source-table, dark disabled primary button, and dark status dots.
  assert.match(neutralCss, /\.wb-neutral \.wb-bar-field input\.wb-input:disabled\s*\{[\s\S]*?background-color:\s*transparent;/);
  assert.match(neutralCss, /:root\[data-theme='dark'\] \.wb-neutral :is\(\.wb-action\.is-primary, \.btn\.primary\):disabled\s*\{[\s\S]*?background-color:\s*rgb\(255 255 255 \/ 14%\);[\s\S]*?opacity:\s*1;/);
  assert.match(neutralCss, /:root\[data-theme='dark'\] \.wb-neutral :is\(\.status-value, \.wb-status-pill\)\[data-value='pending'\] i\s*\{[\s\S]*?background:\s*#e8c668;/);

  // Expanded superellipse(1.25), padding-box, and inset focus offset on .wb-scroll-layer.
  const superellipseBlock = neutralCss.match(/@supports \(corner-shape: superellipse\(1\.25\)\)\s*\{([\s\S]*?corner-shape:\s*superellipse\(1\.25\);)/)?.[1] || '';
  for (const selector of ['.inspector-footer', '.wb-modal .close', '.wb-date-day', '.wb-number-actions button', '.dropdown-popup', '.dropdown-scroll-button', ".graph-controls [data-graph-action='focus-readable']", '.wb-action.is-primary']) {
    assert.ok(superellipseBlock.includes(selector), `Expected ${selector} inside superellipse(1.25) block`);
  }
  assert.match(neutralCss, /@media \(max-width: 760px\), \(pointer: coarse\)\s*\{[\s\S]*?\.wb-neutral \.wb-number-actions button:disabled\s*\{[\s\S]*?background-clip:\s*padding-box;[\s\S]*?box-shadow:\s*none;/);
  assert.match(neutralCss, /\.wb-scroll-layer\[tabindex=['"]0['"]\][\s\S]*?:focus-visible\s*\{[\s\S]*?outline-offset:\s*-2px;/);
  assert.match(scrollbarsCss, /\.wb-scroll-layer\[tabindex=['"]0['"]\][\s\S]*?:focus-visible\s*\{[\s\S]*?outline-offset:\s*-2px;/);
  assert.match(scrollbarsCss, /\.dropdown-scroll-button\s*\{[\s\S]*?background-clip:\s*padding-box;/);
  assert.match(dsCss, /\.wb-neutral \.ds-nav \.btn\.small\s*\{[\s\S]*?background-clip:\s*padding-box;/);
});


test('neutral CSS preserves sticky dock, th row-number size, gentle disclosure hover, and single graph clear button', () => {
  const neutralCss = fs.readFileSync(path.join(staticRoot, 'neutral-components.css'), 'utf8');
  const dsCss = fs.readFileSync(path.join(staticRoot, 'design-system.css'), 'utf8');
  const owCss = fs.readFileSync(path.join(staticRoot, 'order-workbench.css'), 'utf8');
  const componentsCss = fs.readFileSync(path.join(staticRoot, 'components.css'), 'utf8');

  assert.match(neutralCss, /\.wb-neutral \.wb-sticky-dock\s*\{/);
  assert.match(neutralCss, /--wb-disclosure-hover-alpha:\s*2\.5%/);
  assert.match(neutralCss, /\.wb-neutral details\s*>\s*summary[\s\S]*?--wb-hover-alpha:\s*var\(--wb-disclosure-hover-alpha\)/);
  assert.match(neutralCss, /--wb-placeholder:\s*#7a7c84;/);
  assert.match(neutralCss, /\.wb-neutral input\[type='search'\]::-webkit-search-cancel-button[\s\S]*?display:\s*none;/);
  assert.match(neutralCss, /\.wb-neutral :is\(\.search,\s*\.graph-search\)\s*\{[^}]*?display:\s*flex;/);
  assert.match(neutralCss, /\.wb-neutral :is\(\.search,\s*\.graph-search\)\s+input:not\(\[type='checkbox'\]\):not\(\[type='radio'\]\):not\(\.wb-search-bare\)\s*\{[^}]*?align-self:\s*stretch;[^}]*?border-radius:\s*calc\(var\(--wb-control-radius\) - var\(--wb-edge-width\)\);/s);
  assert.match(neutralCss, /\.wb-neutral \.wb-search-clear\s*\{/);
  assert.match(neutralCss, /textarea:not\(\.wb-code-input\)/);
  assert.match(componentsCss, /pre\.wb-code-block:not\(\.wb-code-highlight\)\s+\.wb-code-line::before/);
  assert.match(dsCss, /\.wb-neutral\s+\.ds-sticky-table\s+td\.row-number\s*\{[^}]*?font-size:\s*12px;/);
  assert.doesNotMatch(dsCss, /\.ds-sticky-table\s+\.row-number\s*\{[^}]*?font-size:\s*12px;/);
  assert.match(owCss, /#order-workbench\s+\.wb-orders-viewport\s*\{[^}]*?scroll-padding-block-start:\s*116px;/);
  assert.match(owCss, /#order-workbench\s+\.wb-orders-table\s+td\.row-number\s*\{[^}]*?font-size:\s*12px;/);
  assert.doesNotMatch(owCss, /\.wb-orders-table\s+\.row-number\s*\{[^}]*?font-size:\s*12px;/);
});
