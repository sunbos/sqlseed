const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { Element, createDom, loadFrontend } = require('./frontend_helpers.cjs');

const staticRoot = path.join(__dirname, '../src/sqlseed_web/static');

function fakeTimers() {
  let nextId = 0;
  const active = new Map();
  return {
    active,
    setTimeout(callback, delay) {
      const id = ++nextId;
      active.set(id, { callback, delay });
      return id;
    },
    clearTimeout(id) {
      active.delete(id);
    },
    runDelay(expectedDelay) {
      for (const [id, entry] of [...active.entries()]) {
        if (entry.delay === expectedDelay) {
          active.delete(id);
          entry.callback();
        }
      }
    }
  };
}

function createOrderWorkbenchHarness({ reducedMotion = false, queryString = '' } = {}) {
  const document = createDom();
  const window = new Element('window');
  window.scrollY = 0;
  window.scrollTo = (_x, y) => { window.scrollY = Number(y) || 0; };
  const motionMedia = { matches: reducedMotion, addEventListener() {}, removeEventListener() {} };
  window.matchMedia = query => query === '(prefers-reduced-motion: reduce)'
    ? motionMedia
    : { matches: false, addEventListener() {}, removeEventListener() {} };

  const baseCreate = document.createElement.bind(document);
  document.createElement = tag => {
    const el = baseCreate(tag);
    el.offsetLeft = 0;
    el.offsetWidth = 80;
    el.offsetHeight = 56;
    el.clientWidth = 1080;
    el.clientHeight = 380;
    el.scrollHeight = 380;
    el.scrollWidth = 1080;
    el.scrollTop = 0;
    el.scrollLeft = 0;
    el.scrollTo = opts => {
      if (opts && typeof opts === 'object' && 'top' in opts) el.scrollTop = opts.top;
    };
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
    Object.defineProperty(el, 'inert', {
      get: () => el.getAttribute('inert') !== null,
      set: value => (value ? el.setAttribute('inert', '') : el.removeAttribute('inert'))
    });
    el.focus = options => {
      document.activeElement = el;
      el.focusOptions = options;
    };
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
    if (tag === 'input') {
      Object.defineProperty(el, 'valueAsNumber', {
        get: () => Number(String(el.value ?? '').trim())
      });
    }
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

  const root = document.createElement('body');
  root.id = 'order-workbench';
  const app = document.createElement('div');
  app.id = 'app';
  root.append(app);

  const timers = fakeTimers();
  let storedTheme = null;
  const location = { hash: '#/workbench', search: queryString, pathname: '/static/order-workbench.html' };
  window.location = location;
  window.sqlseedTheme = {
    get: () => ({ preference: storedTheme || 'system', resolved: storedTheme === 'dark' ? 'dark' : 'light' }),
    setPreference: next => {
      storedTheme = next;
      const resolved = next === 'dark' ? 'dark' : 'light';
      document.documentElement.dataset.theme = resolved;
      window.dispatchEvent({ type: 'sqlseed:theme-changed', detail: { preference: next, resolved } });
      return { preference: next, resolved };
    }
  };
  const bindings = {
    document,
    window,
    location,
    history: { state: null, replaceState: () => {} },
    URLSearchParams,
    setTimeout: timers.setTimeout,
    clearTimeout: timers.clearTimeout,
    localStorage: {
      getItem: key => (key === 'sqlseed.ui.theme' ? storedTheme : null),
      setItem: (key, val) => { if (key === 'sqlseed.ui.theme') storedTheme = val; },
      removeItem: () => { storedTheme = null; }
    },
    innerWidth: 1440,
    innerHeight: 900
  };

  const ctx = loadFrontend('order-workbench-fixture.js', bindings);
  const wbCode = fs.readFileSync(path.join(staticRoot, 'js/order-workbench.js'), 'utf8')
    .replace(/^import[\s\S]*?;\s*\n/gm, '')
    .replace(/^export /gm, '');
  vm.runInContext(wbCode, ctx, { filename: 'order-workbench.js' });
  document.documentElement.replaceChildren(root);
  document.body = root;
  const controller = ctx.mountOrderWorkbench({ container: app, rootElement: root, queryString });

  return {
    document,
    window,
    root,
    app,
    timers,
    location,
    ctx,
    controller
  };
}

test('order workbench renders fixture catalog, 5 columns, 10 rows and closed drawer by default', () => {
  const { app, root, controller } = createOrderWorkbenchHarness();
  try {
    assert.equal(root.querySelectorAll('.wb-catalog-row').length, 4);
    assert.equal(root.querySelector('.wb-catalog-row.selected').textContent.includes('orders'), true);
    assert.equal(root.querySelector('.wb-scope-note').textContent.includes('已选择 1 张表'), true);
    assert.equal(root.querySelector('#sample-summary').textContent, '5 个字段 · 10 行');
    assert.equal(root.querySelector('#sample-table').querySelector('tbody').querySelectorAll('tr').length, 10);
    assert.equal(root.querySelector('#sample-table').querySelector('thead').querySelectorAll('th').length, 6); // # + 5 fields

    const selectAll = root.querySelector('#select-all');
    assert.equal(selectAll.checked, true);
    assert.equal(selectAll.indeterminate, false);
    assert.equal(root.querySelector('#order-fields').hidden, true);

    const disabledChecks = root.querySelector('.wb-unavailable').querySelectorAll('input.wb-check');
    assert.equal(disabledChecks.length, 1);
    assert.equal(disabledChecks[0].disabled, true);

    const payload = JSON.parse(root.querySelector('#sample-response').querySelector('pre').textContent);
    assert.equal(payload.table, 'orders');
    assert.equal(payload.preview_count, 10);
    assert.deepEqual(payload.fields, ['order_no', 'customer_name', 'status', 'amount_cents', 'created_at']);
    assert.equal(payload.rows.length, 10);

    const drawer = app.querySelector('#field-drawer');
    assert.equal(drawer.getAttribute('data-open'), 'false');
    assert.equal(drawer.getAttribute('inert'), '');
  } finally {
    controller.destroy();
  }
});

test('select-all tri-state, Escape collapse, and invalid row count preserve draft and update table + JSON', async () => {
  const { document, root, controller } = createOrderWorkbenchHarness();
  try {
    const toggleBtn = root.querySelector('.wb-fields-toggle');
    await toggleBtn.click();
    assert.equal(toggleBtn.getAttribute('aria-expanded'), 'true');
    assert.equal(root.querySelector('#order-fields').hidden, false);

    // Unchecking one column enters indeterminate state on master checkbox.
    const statusBox = root.querySelector('input[name="column"][value="status"]');
    statusBox.checked = false;
    await statusBox.dispatchEvent('change');
    const master = root.querySelector('#select-all');
    assert.equal(master.checked, false);
    assert.equal(master.indeterminate, true);
    assert.equal(toggleBtn.textContent.trim(), '显示字段 4/5');
    assert.equal(root.querySelector('#sample-summary').textContent, '4 个字段 · 10 行');
    assert.equal(root.querySelector('#sample-table').querySelector('thead').querySelectorAll('th').length, 5);

    // Clicking master from indeterminate selects all columns again.
    master.checked = !master.checked;
    await master.dispatchEvent('change');
    assert.equal(master.checked, true);
    assert.equal(master.indeterminate, false);
    assert.equal(toggleBtn.textContent.trim(), '显示字段 5/5');

    // Clicking master while all selected clears all columns and disables preview modal trigger.
    master.checked = !master.checked;
    await master.dispatchEvent('change');
    assert.equal(master.checked, false);
    assert.equal(master.indeterminate, false);
    assert.equal(root.querySelector('#open-preview').disabled, true);
    assert.equal(root.querySelector('.wb-orders-empty').textContent.includes('尚未选择字段'), true);

    // Restore all columns via master.
    master.checked = !master.checked;
    await master.dispatchEvent('change');
    assert.equal(root.querySelector('#open-preview').disabled, false);

    // Escape inside #orders-bar collapses field list and focuses toggleBtn.
    await root.querySelector('#orders-bar').dispatchEvent({ type: 'keydown', key: 'Escape' });
    assert.equal(root.querySelector('#order-fields').hidden, true);
    assert.equal(document.activeElement, toggleBtn);

    // Invalid count keeps draft intact, marks aria-invalid, shows error, disables modal trigger.
    const input = root.querySelector('#preview-count');
    input.value = '0';
    await input.dispatchEvent('input');
    assert.equal(input.value, '0');
    assert.equal(input.getAttribute('aria-invalid'), 'true');
    assert.equal(root.querySelector('#open-preview').disabled, true);
    assert.match(root.querySelector('#count-error').textContent, /1 到 10/);

    // Valid count updates table rows and JSON rows cleanly.
    input.value = '4';
    await input.dispatchEvent('input');
    assert.equal(input.getAttribute('aria-invalid'), 'false');
    assert.equal(root.querySelector('#count-error').textContent, '');
    assert.equal(root.querySelector('#open-preview').disabled, false);
    assert.equal(root.querySelector('#sample-table').querySelector('tbody').querySelectorAll('tr').length, 4);
    assert.equal(JSON.parse(root.querySelector('#sample-response').querySelector('pre').textContent).rows.length, 4);
  } finally {
    controller.destroy();
  }
});

test('non-modal field drawer, tabs, reset dialog, and three-layer exclusive 700ms scroll work cleanly', async () => {
  const { document, window, root, timers, controller } = createOrderWorkbenchHarness();
  try {
    // Open drawer from header trigger for amount_cents.
    const amountBtn = root.querySelector('.wb-col-trigger[data-column="amount_cents"]');
    await amountBtn.click();
    const drawer = root.querySelector('#field-drawer');
    assert.equal(drawer.getAttribute('data-open'), 'true');
    assert.equal(root.querySelector('#field-title').textContent, 'amount_cents');
    assert.equal(amountBtn.getAttribute('aria-expanded'), 'true');

    // Switch tab to 字段信息 and verify facts.
    await root.querySelector('#tab-info').click();
    assert.equal(root.querySelector('#tab-info').getAttribute('aria-selected'), 'true');
    assert.equal(root.querySelector('#panel-info').hidden, false);
    assert.equal(root.querySelector('#panel-rules').hidden, true);
    assert.equal(root.querySelector('[data-fact="definition"]').textContent, 'INTEGER · NOT NULL');

    // Escape closes drawer and restores focus to opener.
    await document.dispatchEvent({ type: 'keydown', key: 'Escape' });
    assert.equal(drawer.getAttribute('data-open'), 'false');
    assert.equal(document.activeElement, amountBtn);

    // Three-layer scroll exclusivity & 700ms reset.
    const ordersViewport = root.querySelector('#orders-viewport');
    const jsonPre = root.querySelector('#sample-response').querySelector('pre');
    ordersViewport.scrollTop = 48;
    await ordersViewport.dispatchEvent('scroll');
    assert.equal(root.getAttribute('data-scroll-active'), 'orders');
    assert.equal(ordersViewport.getAttribute('data-scrolling'), 'true');
    assert.equal(jsonPre.getAttribute('data-scrolling'), null);

    // Scrolling json preempts orders immediately.
    jsonPre.scrollTop = 24;
    await jsonPre.dispatchEvent('scroll');
    assert.equal(root.getAttribute('data-scroll-active'), 'json');
    assert.equal(jsonPre.getAttribute('data-scrolling'), 'true');
    assert.equal(ordersViewport.getAttribute('data-scrolling'), null);

    // Scrolling page preempts json immediately.
    window.scrollY = 90;
    await window.dispatchEvent('scroll');
    assert.equal(root.getAttribute('data-scroll-active'), 'page');
    assert.equal(document.documentElement.getAttribute('data-scrolling'), 'true');
    assert.equal(jsonPre.getAttribute('data-scrolling'), null);

    // After 700ms idle timer, all scroll indicators reset calmly.
    timers.runDelay(700);
    assert.equal(root.getAttribute('data-scroll-active'), null);
    assert.equal(document.documentElement.getAttribute('data-scrolling'), null);

    // Modify count, then confirm Reset dialog restores default 10 rows and 5 columns.
    const countInput = root.querySelector('#preview-count');
    countInput.value = '2';
    await countInput.dispatchEvent('input');
    await root.querySelector('#reset-preview').click();
    const confirmModal = document.body.querySelector('.modal');
    assert.ok(confirmModal);
    const confirmBtn = confirmModal.querySelector('.is-primary');
    await confirmBtn.click();
    assert.equal(countInput.value, '10');
    assert.equal(root.querySelector('#sample-table').querySelector('tbody').querySelectorAll('tr').length, 10);
  } finally {
    controller.destroy();
  }
});

test('reduced motion suppresses three-layer active scroll highlight and secondary routes render', async () => {
  const { window, root, location, controller } = createOrderWorkbenchHarness({ reducedMotion: true });
  try {
    const ordersViewport = root.querySelector('#orders-viewport');
    ordersViewport.scrollTop = 64;
    await ordersViewport.dispatchEvent('scroll');
    assert.equal(root.getAttribute('data-scroll-active'), null);
    assert.equal(ordersViewport.getAttribute('data-scrolling'), null);

    location.hash = '#/configs';
    await window.dispatchEvent('hashchange');
    assert.equal(root.querySelector('.wb-layout').hidden, true);
    assert.equal(root.querySelector('.wb-route-view').hidden, false);
    assert.match(root.querySelector('.wb-route-view').textContent, /当前订单预览配置/);

    location.hash = '#/workbench';
    await window.dispatchEvent('hashchange');
    assert.equal(root.querySelector('.wb-layout').hidden, false);
  } finally {
    controller.destroy();
  }
});

test('field drawer and config-pop close mutually without stealing focus and clean up listeners', async () => {
  const { document, root, controller } = createOrderWorkbenchHarness();
  const drawer = root.querySelector('#field-drawer');
  const configPop = root.querySelector('details.config-pop');
  const configSummary = configPop.querySelector('summary');
  const drawerToggle = root.querySelector('.wb-field-toggle');

  // 1. Opening drawer via setDrawerOpen closes an already-open config-pop.
  configPop.open = true;
  assert.equal(configPop.open, true);
  controller.setDrawerOpen(true, drawerToggle);
  assert.equal(drawer.getAttribute('data-open'), 'true');
  assert.equal(configPop.open, false);

  // 2. Clicking config-pop summary while closed closes an open drawer without stealing focus.
  configSummary.focus();
  await configSummary.click();
  assert.equal(drawer.getAttribute('data-open'), 'false');
  assert.equal(drawer.getAttribute('inert'), '');
  assert.equal(document.activeElement, configSummary);

  // 3. Native toggle opening config-pop (e.g. keyboard activation) also closes an open drawer.
  controller.setDrawerOpen(true, drawerToggle);
  assert.equal(drawer.getAttribute('data-open'), 'true');
  configSummary.focus();
  configPop.open = true;
  await configPop.dispatchEvent('toggle');
  assert.equal(drawer.getAttribute('data-open'), 'false');
  assert.equal(document.activeElement, configSummary);

  // 4. Re-opening drawer via column trigger closes open config-pop.
  await root.querySelector('.wb-col-trigger[data-column="status"]').click();
  assert.equal(drawer.getAttribute('data-open'), 'true');
  assert.equal(configPop.open, false);

  // 5. destroy() detaches mutual-close listeners on configSummary & configPop.
  controller.destroy();
  assert.equal(configSummary.listeners.get('click')?.size ?? 0, 0);
  assert.equal(configPop.listeners.get('toggle')?.size ?? 0, 0);
});

test('order-workbench CSS preserves z-index stack, route view framing, and dark contrast rules', () => {
  const owCss = fs.readFileSync(path.join(staticRoot, 'order-workbench.css'), 'utf8');
  const neutralCss = fs.readFileSync(path.join(staticRoot, 'neutral-components.css'), 'utf8');

  assert.match(neutralCss, /\.wb-neutral \.config-pop > \.plan-facts\s*\{[\s\S]*?z-index:\s*3;/);
  assert.match(neutralCss, /\.wb-neutral \.glass-nav\s*\{[\s\S]*?z-index:\s*4;/);
  assert.match(neutralCss, /\.wb-neutral \.wb-glass-drawer,\s*\.wb-neutral #field-drawer\s*\{[\s\S]*?z-index:\s*5;/);
  assert.match(neutralCss, /\.wb-neutral \.wb-sticky-bar,\s*\.wb-neutral \.wb-orders-bar\s*\{[\s\S]*?z-index:\s*2;/);

  assert.match(owCss, /#order-workbench \.wb-route-view\s*\{[\s\S]*?background:\s*var\(--shell-surface\);[\s\S]*?background-clip:\s*padding-box;[\s\S]*?border:\s*1px solid var\(--rest-edge\);/);
  assert.match(owCss, /@supports \(corner-shape: superellipse\(1\.25\)\)\s*\{\s*#order-workbench \.wb-route-view\s*\{\s*corner-shape:\s*superellipse\(1\.25\);/);
  assert.match(owCss, /#order-workbench \.wb-catalog-row \.table-tick\s*\{[\s\S]*?color:\s*inherit;/);
});
