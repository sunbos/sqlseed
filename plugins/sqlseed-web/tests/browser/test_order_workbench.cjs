'use strict';

// Real Chrome + real HTTP verification for #52 Order Workbench & #55 components.
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');
const { test } = require('node:test');

const defaultChrome = process.platform === 'darwin'
  ? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
  : 'google-chrome';
const python = process.env.PYTHON || 'python';
const chrome = process.env.CHROME_BIN || defaultChrome;

function rgbaAlpha(color) {
  if (!color || color === 'transparent') return 0;
  const rgba = color.match(/^rgba\([^,]+,[^,]+,[^,]+,\s*([0-9.]+)\s*\)$/);
  if (rgba) return Number(rgba[1]);
  if (/^rgb\(/.test(color)) return 1;
  return Number.NaN;
}

async function until(check, description, timeout = 25000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    const result = await check();
    if (result) return result;
    await delay(80);
  }
  throw new Error(`Timed out waiting for ${description}`);
}

async function stop(child) {
  if (!child || !child.pid || child.exitCode !== null || child.signalCode !== null) return;
  const exited = once(child, 'exit');
  child.kill('SIGTERM');
  const forced = setTimeout(() => child.kill('SIGKILL'), 5000);
  try {
    await exited;
  } finally {
    clearTimeout(forced);
  }
}

function protocol(child) {
  let id = 0;
  let buffer = '';
  const pending = new Map();
  const runtimeErrors = [];
  const consoleErrors = [];
  const networkFailures = [];
  const events = {
    onConsole(fn) { consoleListeners.push(fn); }
  };
  const consoleListeners = [];
  function fail(error) {
    for (const request of pending.values()) request.reject(error);
    pending.clear();
  }
  child.on('error', fail);
  child.on('exit', () => fail(new Error('Chrome exited')));
  child.stdio[3].on('error', fail);
  child.stdio[4].setEncoding('utf8');
  child.stdio[4].on('data', chunk => {
    buffer += chunk;
    let end;
    while ((end = buffer.indexOf('\0')) >= 0) {
      const message = JSON.parse(buffer.slice(0, end));
      buffer = buffer.slice(end + 1);
      if (message.method === 'Runtime.exceptionThrown') {
        runtimeErrors.push(message.params.exceptionDetails.text + ': ' +
          (message.params.exceptionDetails.exception?.description || ''));
      }
      if (message.method === 'Runtime.consoleAPICalled' && message.params.type === 'error') {
        consoleErrors.push(message.params.args.map(a => a.value ?? a.description ?? '').join(' '));
      }
      if (message.method === 'Network.responseReceived' &&
          message.params.response.status >= 400 &&
          !message.params.response.url.endsWith('/favicon.ico')) {
        networkFailures.push(`${message.params.response.status} ${message.params.response.url}`);
      }
      if (message.method === 'Network.loadingFailed') {
        networkFailures.push(`FAILED ${message.params.errorText}`);
      }
      const request = pending.get(message.id);
      if (!request) continue;
      pending.delete(message.id);
      if (message.error) request.reject(new Error(JSON.stringify(message.error)));
      else request.resolve(message.result);
    }
  });
  return {
    events,
    runtimeErrors,
    consoleErrors,
    networkFailures,
    call(method, params = {}, sessionId, timeout = 12000) {
      return new Promise((resolve, reject) => {
        const requestId = ++id;
        const timer = setTimeout(() => {
          pending.delete(requestId);
          reject(new Error(`Chrome command timed out: ${method}`));
        }, timeout);
        pending.set(requestId, {
          resolve: value => { clearTimeout(timer); resolve(value); },
          reject: error => { clearTimeout(timer); reject(error); }
        });
        child.stdio[3].write(JSON.stringify({ id: requestId, method, params, sessionId }) + '\0');
      });
    }
  };
}

test('browser order workbench: B glass bar, 3-layer 700ms scroll, drawer, controls, a11y and 390px layout', { timeout: 180000 }, async t => {
  const temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'sqlseed-order-wb-'));
  const environment = {
    PATH: process.env.PATH,
    ...(process.env.LD_LIBRARY_PATH ? { LD_LIBRARY_PATH: process.env.LD_LIBRARY_PATH } : {}),
    HOME: temporary,
    TMPDIR: temporary,
    LANG: 'C.UTF-8',
    PYTHONUNBUFFERED: '1',
    SQLSEED_WEB_WORKSPACE_PATH: path.join(temporary, 'workspace.sqlite3'),
    SQLSEED_WEB_SETTINGS_PATH: path.join(temporary, 'settings.json'),
    SQLSEED_CACHE_DIR: path.join(temporary, 'cache')
  };
  let server, browser;
  let serverLog = '';
  let browserLog = '';
  t.after(async () => {
    await stop(browser);
    await stop(server);
    fs.rmSync(temporary, { recursive: true, force: true });
  });

  server = spawn(python, ['-m', 'uvicorn', 'sqlseed_web.app:create_app', '--factory',
    '--host', '127.0.0.1', '--port', '0'], { env: environment, stdio: ['ignore', 'pipe', 'pipe'] });
  server.on('error', err => { serverLog += String(err); });
  for (const stream of [server.stdout, server.stderr]) stream.on('data', chunk => { serverLog += chunk; });
  const baseURL = await until(() => {
    if (server.exitCode !== null) throw new Error(`Server exited: ${serverLog}`);
    return serverLog.match(/http:\/\/127\.0\.0\.1:\d+/)?.[0];
  }, 'HTTP server startup');

  browser = spawn(chrome, ['--headless=new', '--remote-debugging-pipe',
    `--user-data-dir=${path.join(temporary, 'chrome')}`, '--no-first-run',
    '--no-default-browser-check', '--password-store=basic', '--disable-background-networking',
    '--disable-component-update', '--proxy-server=direct://', '--window-size=1440,900', 'about:blank'],
  { stdio: ['ignore', 'ignore', 'pipe', 'pipe', 'pipe'] });
  browser.stderr.on('data', chunk => { browserLog += chunk; });

  const cdp = protocol(browser);
  try {
  await cdp.call('Browser.getVersion', {}, undefined, 60000);
  const { targetId } = await cdp.call('Target.createTarget', { url: 'about:blank' });
  const { sessionId: session } = await cdp.call('Target.attachToTarget', { targetId, flatten: true });
  const call = (method, params, timeout = 30000) => cdp.call(method, params, session, timeout);
  const evaluate = async expression => {
    const result = await call('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    if (result.exceptionDetails) {
      throw new Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text);
    }
    return result.result.value;
  };
  const wait = (expr, desc, timeout = 20000) => until(() => evaluate(expr), desc, timeout);
  const key = async (keyName, code, keyCode, modifiers = 0) => {
    await call('Input.dispatchKeyEvent', { type: 'keyDown', key: keyName, code, modifiers, windowsVirtualKeyCode: keyCode });
    await call('Input.dispatchKeyEvent', { type: 'keyUp', key: keyName, code, modifiers, windowsVirtualKeyCode: keyCode });
  };
  const click = async selector => {
    const pt = await wait(`(() => {
      const e = document.querySelector(${JSON.stringify(selector)});
      if (!e || e.disabled) return false;
      const r = e.getBoundingClientRect();
      if (!r.width || !r.height) return false;
      if (r.right > window.innerWidth || r.left < 0) return false;
      return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
    })()`, `clickable ${selector}`);
    await call('Input.dispatchMouseEvent', { type: 'mousePressed', ...pt, button: 'left', clickCount: 1 });
    await call('Input.dispatchMouseEvent', { type: 'mouseReleased', ...pt, button: 'left', clickCount: 1 });
  };

  await call('Runtime.enable');
  await call('Page.enable');
  await call('Network.enable');
  await call('Emulation.setDeviceMetricsOverride', {
    width: 1440,
    height: 900,
    deviceScaleFactor: 2,
    mobile: false
  });

  await call('Page.navigate', { url: `${baseURL}/static/order-workbench.html` });
  await wait(`document.fonts.status === 'loaded' && document.querySelectorAll('#sample-table tbody tr').length === 10`, 'order workbench load');

  // 1. Font + initial layout + rest bar vs opaque header state + z-index stack + transparent #source-table.
  const initial = await evaluate(`(() => {
    const bar = document.querySelector('#orders-bar');
    const vp = document.querySelector('#orders-viewport');
    const th = document.querySelector('#sample-table thead th');
    const source = document.querySelector('#source-table');
    const barStyle = getComputedStyle(bar);
    const thStyle = getComputedStyle(th);
    const sourceStyle = getComputedStyle(source);
    return {
      fontLoaded: document.fonts.check('500 14px "Sqlseed Rounded"'),
      theme: document.documentElement.dataset.theme,
      overlapAtRest: vp.hasAttribute('data-overlap'),
      barBackdropAtRest: barStyle.backdropFilter,
      thBg: thStyle.backgroundColor,
      sourceDisabled: source.disabled,
      sourceBg: sourceStyle.backgroundColor,
      sourceBorder: sourceStyle.borderTopColor,
      sourceShadow: sourceStyle.boxShadow,
      planFactsZ: getComputedStyle(document.querySelector('.config-pop > .plan-facts')).zIndex,
      drawerZ: getComputedStyle(document.querySelector('#field-drawer')).zIndex,
      navZ: getComputedStyle(document.querySelector('.glass-nav')).zIndex,
      ordersBarZ: barStyle.zIndex,
      pageOverflow: document.documentElement.scrollHeight - document.documentElement.clientHeight,
      ordersOverflow: vp.scrollHeight - vp.clientHeight,
      jsonOverflow: document.querySelector('#sample-response pre').scrollHeight - document.querySelector('#sample-response pre').clientHeight
    };
  })()`);
  assert.equal(initial.fontLoaded, true);
  assert.equal(initial.theme, 'light');
  assert.equal(initial.overlapAtRest, false);
  assert.equal(initial.barBackdropAtRest, 'none');
  assert.equal(initial.thBg, 'rgb(255, 255, 255)');
  assert.equal(initial.sourceDisabled, true);
  assert.equal(initial.sourceBg, 'rgba(0, 0, 0, 0)');
  assert.equal(initial.sourceBorder, 'rgba(0, 0, 0, 0)');
  assert.equal(initial.sourceShadow, 'none');
  assert.equal(initial.ordersBarZ, '2');
  assert.equal(initial.planFactsZ, '3');
  assert.equal(initial.navZ, '4');
  assert.equal(initial.drawerZ, '5');
  assert.ok(initial.pageOverflow > 10, `expected scrollable page, got ${initial.pageOverflow}`);
  assert.ok(initial.ordersOverflow > 40, `expected scrollable orders, got ${initial.ordersOverflow}`);
  assert.ok(initial.jsonOverflow > 40, `expected scrollable json, got ${initial.jsonOverflow}`);

  // 2. Scroll orders -> glass overlap activates on bar while thead th stays opaque and aligned underneath.
  await evaluate(`document.querySelector('#orders-viewport').scrollTop = 120;`);
  const overlapped = await wait(`(() => {
    const vp = document.querySelector('#orders-viewport');
    if (!vp.hasAttribute('data-overlap')) return false;
    const bar = document.querySelector('#orders-bar');
    const th = document.querySelector('#sample-table thead th');
    return {
      overlap: vp.hasAttribute('data-overlap'),
      barBackdrop: getComputedStyle(bar).backdropFilter,
      barBg: getComputedStyle(bar).backgroundColor,
      thBg: getComputedStyle(th).backgroundColor,
      barBottom: bar.getBoundingClientRect().bottom,
      thTop: th.getBoundingClientRect().top,
      scrollActive: document.querySelector('#order-workbench').getAttribute('data-scroll-active'),
      ordersThumb: getComputedStyle(vp).scrollbarColor,
      jsonThumb: getComputedStyle(document.querySelector('#sample-response pre')).scrollbarColor
    };
  })()`, 'orders overlap');
  assert.equal(overlapped.overlap, true);
  assert.match(overlapped.barBackdrop, /blur\(13px\)/);
  assert.match(overlapped.barBg, /rgba?\(250,\s*250,\s*251/);
  assert.equal(overlapped.thBg, 'rgb(255, 255, 255)');
  assert.ok(overlapped.thTop >= Math.floor(overlapped.barBottom) - 1);
  assert.equal(overlapped.scrollActive, 'orders');
  assert.notEqual(overlapped.ordersThumb, overlapped.jsonThumb);
  const settledOverlapBg = await wait(`(() => {
    const bg = getComputedStyle(document.querySelector('#orders-bar')).backgroundColor;
    const m = bg.match(/^rgba\\([^,]+,[^,]+,[^,]+,\\s*([0-9.]+)\\s*\\)$/);
    return m && Math.abs(Number(m[1]) - 0.78) < 0.02 ? bg : false;
  })()`, 'orders overlap background transition settle');
  assert.match(settledOverlapBg, /rgba\(250,\s*250,\s*251/);
  assert.ok(Math.abs(rgbaAlpha(settledOverlapBg) - 0.78) < 0.03, `Expected ~0.78 alpha on overlap bar, got ${settledOverlapBg}`);

  // 3. ~700ms idle settle resets active scroll state back to calm.
  await wait(`document.querySelector('#order-workbench').getAttribute('data-scroll-active') === null`, '700ms idle reset', 2500);
  const settled = await evaluate(`({
    scrollActive: document.querySelector('#order-workbench').getAttribute('data-scroll-active'),
    ordersThumb: getComputedStyle(document.querySelector('#orders-viewport')).scrollbarColor,
    jsonThumb: getComputedStyle(document.querySelector('#sample-response pre')).scrollbarColor
  })`);
  assert.equal(settled.scrollActive, null);
  assert.equal(settled.ordersThumb, settled.jsonThumb);

  // 3b. Verify sticky dock containment, # th font-size matching header row, header overlap clearance, and syntax-highlighted sample JSON.
  await evaluate(`document.querySelector('#orders-viewport').scrollTop = 180;`);
  await delay(60);
  const owRegression = await evaluate(`(() => {
    const viewport = document.querySelector('#orders-viewport');
    const dock = viewport.querySelector('.wb-sticky-dock');
    const bar = document.querySelector('#orders-bar');
    const th0 = document.querySelector('#sample-table thead th.row-number');
    const th1 = document.querySelector('#sample-table thead th:nth-of-type(2)');
    const td0 = document.querySelector('#sample-table tbody td.row-number');
    const jsonPre = document.querySelector('#sample-response pre');
    const firstLine = jsonPre?.querySelector('.wb-code-line');
    return {
      dockContainsBar: Boolean(dock && bar && dock.contains(bar)),
      scrollPadStart: getComputedStyle(viewport).scrollPaddingBlockStart,
      th0Size: getComputedStyle(th0).fontSize,
      th1Size: getComputedStyle(th1).fontSize,
      td0Size: getComputedStyle(td0).fontSize,
      thClipPath: getComputedStyle(th0).clipPath,
      barBottom: bar.getBoundingClientRect().bottom,
      thTop: th0.getBoundingClientRect().top,
      jsonLang: jsonPre?.getAttribute('data-language'),
      jsonTokCount: jsonPre ? jsonPre.querySelectorAll('.wb-tok-key').length : 0,
      jsonLineBefore: firstLine ? getComputedStyle(firstLine, '::before').content : null,
      jsonHasHead: Boolean(jsonPre?.previousElementSibling?.classList.contains('wb-disclosure-code-head')),
      parsedRowsCount: JSON.parse(jsonPre.textContent).rows.length
    };
  })()`);
  assert.equal(owRegression.dockContainsBar, true);
  assert.equal(owRegression.scrollPadStart, '116px');
  assert.equal(owRegression.th0Size, '13px');
  assert.equal(owRegression.th0Size, owRegression.th1Size);
  assert.equal(owRegression.td0Size, '12px');
  assert.match(owRegression.thClipPath, /inset/);
  assert.ok(owRegression.thTop >= Math.floor(owRegression.barBottom) - 1);
  assert.equal(owRegression.jsonLang, 'json');
  assert.ok(owRegression.jsonTokCount >= 5);
  assert.equal(owRegression.jsonLineBefore, 'counter(code-line)');
  assert.equal(owRegression.jsonHasHead, true);
  assert.equal(owRegression.parsedRowsCount, 10);

  // 4. Three-layer preemption: scroll json -> active='json'; scroll page -> active='page'; reduced-motion disables.
  await evaluate(`document.querySelector('#sample-response pre').scrollTop = 80;`);
  await wait(`document.querySelector('#order-workbench').getAttribute('data-scroll-active') === 'json'`, 'json scroll active');
  await evaluate(`window.scrollTo(0, 140);`);
  await wait(`document.querySelector('#order-workbench').getAttribute('data-scroll-active') === 'page'`, 'page scroll active');
  await wait(`document.querySelector('#order-workbench').getAttribute('data-scroll-active') === null`, 'page 700ms settle', 2500);

  await call('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
  await evaluate(`document.querySelector('#orders-viewport').scrollTop = 160;`);
  await delay(120);
  assert.equal(await evaluate(`document.querySelector('#order-workbench').getAttribute('data-scroll-active')`), null);
  await call('Emulation.setEmulatedMedia', { features: [] });

  // Reset scroll to top before interaction checks.
  await evaluate(`window.scrollTo(0, 0); document.querySelector('#orders-viewport').scrollTop = 0;`);
  await wait(`!document.querySelector('#orders-viewport').hasAttribute('data-overlap')`, 'rest restored');

  // 5. Field selection + wheel guard on focused number input + invalid value + equal-width modal reset.
  await click('#orders-bar .wb-fields-toggle');
  await wait(`!document.querySelector('#order-fields').hidden`, 'fields expanded');
  await click('input[name="column"][value="status"]');
  assert.equal(await evaluate(`document.querySelector('#select-all').indeterminate`), true);
  assert.equal(await evaluate(`document.querySelector('#sample-summary').textContent`), '4 个字段 · 10 行');

  // Focused wheel on #preview-count must NOT mutate value.
  const countPt = await evaluate(`(() => {
    const el = document.querySelector('#preview-count');
    el.focus();
    const r = el.getBoundingClientRect();
    return { x: r.x + r.width / 2, y: r.y + r.height / 2, val: el.value };
  })()`);
  await call('Input.dispatchMouseEvent', { type: 'mouseWheel', x: countPt.x, y: countPt.y, deltaX: 0, deltaY: -120 });
  await delay(80);
  assert.equal(await evaluate(`document.querySelector('#preview-count').value`), countPt.val);

  // Invalid count preserves raw text and disables #open-preview; Reset modal uses equal actions.
  await evaluate(`(() => {
    const el = document.querySelector('#preview-count');
    el.value = '0';
    el.dispatchEvent(new Event('input', { bubbles: true }));
  })()`);
  assert.equal(await evaluate(`document.querySelector('#open-preview').disabled`), true);
  await click('#reset-preview');
  const modalWidths = await wait(`(() => {
    const btns = [...document.querySelectorAll('.modal .wb-modal-actions button')];
    if (btns.length !== 2) return false;
    return btns.map(b => b.getBoundingClientRect().width);
  })()`, 'modal equal actions');
  assert.ok(Math.abs(modalWidths[0] - modalWidths[1]) <= 2, `Expected equal widths, got ${modalWidths}`);
  await click('.modal .wb-modal-actions .is-primary');
  await wait(`document.querySelector('#preview-count').value === '10' && !document.querySelector('.modal')`, 'reset confirmed');
  assert.equal(await evaluate(`document.querySelector('#select-all').checked`), true);

  // 5b. Light .wb-route-view framing (#/configs, #/runs, #/settings) and mutual close (#field-drawer <-> .config-pop).
  for (const route of ['configs', 'runs', 'settings']) {
    await click(`.wb-main-nav [data-route="${route}"]`);
    const routeMetrics = await wait(`(() => {
      const view = document.querySelector('.wb-route-view');
      if (!view || view.hidden) return false;
      const cs = getComputedStyle(view);
      return {
        borderWidth: cs.borderTopWidth,
        borderColor: cs.borderTopColor,
        bg: cs.backgroundColor,
        clip: cs.backgroundClip
      };
    })()`, `light route ${route} framed view`);
    assert.equal(routeMetrics.borderWidth, '1px');
    assert.notEqual(routeMetrics.borderColor, 'rgba(0, 0, 0, 0)');
    assert.equal(routeMetrics.bg, 'rgb(250, 250, 250)');
    assert.equal(routeMetrics.clip, 'padding-box');
  }
  await click('.wb-main-nav [data-route="workbench"]');
  await wait(`!document.querySelector('.wb-layout').hidden`, 'light workbench restored');

  await click('.config-pop summary');
  await wait(`document.querySelector('details.config-pop').open`, 'config-pop opened');
  assert.equal(await evaluate(`getComputedStyle(document.querySelector('.config-pop > .plan-facts')).zIndex`), '3');

  // Programmatic .click() on column trigger avoids pointerdown/focusout so setDrawerOpen(true) itself closes .config-pop.
  await evaluate(`document.querySelector('.wb-col-trigger[data-column="status"]').click();`);
  await wait(`document.querySelector('#field-drawer').dataset.open === 'true' && !document.querySelector('details.config-pop').open`, 'drawer closes open config-pop');

  // Opening .config-pop while #field-drawer is open closes #field-drawer without stealing focus.
  await click('.config-pop summary');
  await wait(`document.querySelector('details.config-pop').open && document.querySelector('#field-drawer').dataset.open === 'false'`, 'config-pop closes open drawer');
  assert.equal(await evaluate(`document.activeElement === document.querySelector('.config-pop summary')`), true);
  await key('Escape', 'Escape', 27);
  await wait(`!document.querySelector('details.config-pop').open`, 'config-pop esc closed');

  // 6. Field drawer open, expanded rule JSON unobstructed, ArrowLeft grip resize, dark theme switch (no transition flash), dark controls & routes.
  await click('.wb-col-trigger[data-column="status"]');
  await wait(`document.querySelector('#field-drawer').dataset.open === 'true'`, 'drawer opened');
  await click('#field-drawer details.field-source summary');
  const ruleJsonMetrics = await wait(`(() => {
    const pre = document.querySelector('#field-drawer details.field-source pre');
    const body = document.querySelector('#field-drawer .inspector-body');
    if (!pre || !pre.offsetHeight) return false;
    return {
      maxHeight: getComputedStyle(pre).maxHeight,
      overflowY: getComputedStyle(pre).overflowY,
      bodyMaxHeight: getComputedStyle(body).maxHeight,
      bodyOverflowY: getComputedStyle(body).overflowY,
      preRectHeight: pre.getBoundingClientRect().height,
      preScrollHeight: pre.scrollHeight,
      text: pre.textContent
    };
  })()`, 'expanded drawer rule JSON');
  assert.equal(ruleJsonMetrics.maxHeight, 'none');
  assert.notEqual(ruleJsonMetrics.overflowY, 'auto');
  assert.equal(ruleJsonMetrics.bodyMaxHeight, 'none');
  assert.equal(ruleJsonMetrics.bodyOverflowY, 'visible');
  assert.ok(ruleJsonMetrics.preRectHeight >= ruleJsonMetrics.preScrollHeight - 2);
  assert.match(ruleJsonMetrics.text, /"refunded"/);
  const widthBefore = await evaluate(`document.querySelector('#field-drawer').getBoundingClientRect().width`);
  await evaluate(`document.querySelector('#field-drawer .edge-grip').focus();`);
  await key('ArrowLeft', 'ArrowLeft', 37);
  const widthAfter = await evaluate(`document.querySelector('#field-drawer').getBoundingClientRect().width`);
  assert.ok(widthAfter > widthBefore, `Expected grip resize to widen drawer (${widthBefore} -> ${widthAfter})`);
  await evaluate(`(() => {
    window.__owThemeTrace = { sawSwitching: false, ordersBarTransition: null };
    const observer = new MutationObserver(() => {
      if (document.documentElement.hasAttribute('data-theme-switching')) {
        window.__owThemeTrace.sawSwitching = true;
        const bar = document.querySelector('#orders-bar');
        if (bar) window.__owThemeTrace.ordersBarTransition = getComputedStyle(bar).transitionDuration;
        observer.disconnect();
      }
    });
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme-switching'] });
  })()`);
  await click('.wb-theme-toggle');
  await wait(`!document.documentElement.hasAttribute('data-theme-switching')`, 'ow theme switch freeze settle');
  const owThemeTrace = await evaluate(`window.__owThemeTrace`);
  assert.equal(await evaluate(`document.documentElement.dataset.theme`), 'dark');
  assert.equal(owThemeTrace.sawSwitching, true);
  assert.equal(owThemeTrace.ordersBarTransition, '0s');

  // Dark #source-table transparency, disabled primary button contrast, and distinct status dot colors.
  await evaluate(`(() => {
    const el = document.querySelector('#preview-count');
    el.value = '0';
    el.dispatchEvent(new Event('input', { bubbles: true }));
  })()`);
  await wait(`document.querySelector('#open-preview').disabled === true`, 'dark disabled primary preview button');
  const darkSourceAndDisabled = await evaluate(`(() => {
    const src = getComputedStyle(document.querySelector('#source-table'));
    const primaryDisabled = getComputedStyle(document.querySelector('#open-preview'));
    return {
      sourceBg: src.backgroundColor,
      sourceBorder: src.borderTopColor,
      sourceShadow: src.boxShadow,
      primaryDisabledBg: primaryDisabled.backgroundColor,
      primaryDisabledOpacity: primaryDisabled.opacity,
      primaryDisabledImage: primaryDisabled.backgroundImage
    };
  })()`);
  assert.equal(darkSourceAndDisabled.sourceBg, 'rgba(0, 0, 0, 0)');
  assert.equal(darkSourceAndDisabled.sourceBorder, 'rgba(0, 0, 0, 0)');
  assert.equal(darkSourceAndDisabled.sourceShadow, 'none');
  assert.equal(darkSourceAndDisabled.primaryDisabledBg, 'rgba(255, 255, 255, 0.14)');
  assert.equal(darkSourceAndDisabled.primaryDisabledOpacity, '1');
  assert.equal(darkSourceAndDisabled.primaryDisabledImage, 'none');
  await evaluate(`(() => {
    const el = document.querySelector('#preview-count');
    el.value = '10';
    el.dispatchEvent(new Event('input', { bubbles: true }));
  })()`);
  await wait(`!document.querySelector('#open-preview').disabled && document.querySelectorAll('#sample-table tbody tr').length === 10`, 'restore 10 rows');

  const darkDots = await evaluate(`(() => {
    const out = {};
    for (const status of ['paid', 'pending', 'refunded']) {
      const dot = document.querySelector(\`.status-value[data-value="\${status}"] i\`);
      out[status] = dot ? getComputedStyle(dot).backgroundColor : null;
    }
    const probe = document.createElement('span');
    probe.className = 'status-value';
    probe.dataset.value = 'shipped';
    const probeDot = document.createElement('i');
    probe.append(probeDot);
    document.querySelector('#order-workbench').append(probe);
    out.shipped = getComputedStyle(probeDot).backgroundColor;
    probe.remove();
    return out;
  })()`);
  assert.equal(darkDots.paid, 'rgb(158, 219, 169)');
  assert.equal(darkDots.pending, 'rgb(232, 198, 104)');
  assert.equal(darkDots.shipped, 'rgb(141, 197, 234)');
  assert.equal(darkDots.refunded, 'rgb(235, 153, 174)');
  assert.equal(new Set(Object.values(darkDots)).size, 4);

  for (const route of ['configs', 'runs']) {
    await click(`.wb-main-nav [data-route="${route}"]`);
    const routeMetrics = await wait(`(() => {
      const view = document.querySelector('.wb-route-view');
      if (!view || view.hidden) return false;
      const cs = getComputedStyle(view);
      return {
        borderWidth: cs.borderTopWidth,
        borderColor: cs.borderTopColor,
        bg: cs.backgroundColor,
        clip: cs.backgroundClip
      };
    })()`, `dark route ${route} framed view`);
    assert.equal(routeMetrics.borderWidth, '1px');
    assert.notEqual(routeMetrics.borderColor, 'rgba(0, 0, 0, 0)');
    assert.equal(routeMetrics.bg, 'rgb(25, 25, 29)');
    assert.equal(routeMetrics.clip, 'padding-box');
  }
  await click('.wb-main-nav [data-route="settings"]');
  const settingsBtnState = await wait(`(() => {
    const view = document.querySelector('.wb-route-view');
    const btn = document.querySelector('.wb-route-actions [data-appearance-choice]');
    const quiet = document.querySelector('.wb-route-actions .wb-action.is-quiet');
    if (!view || view.hidden || !btn || !quiet) return false;
    const viewStyle = getComputedStyle(view);
    return {
      transition: getComputedStyle(btn).transitionDuration,
      quietClip: getComputedStyle(quiet).backgroundClip,
      quietCorner: getComputedStyle(quiet).cornerShape,
      quietBeforeCorner: getComputedStyle(quiet, '::before').cornerShape,
      routeBorderWidth: viewStyle.borderTopWidth,
      routeBorderColor: viewStyle.borderTopColor,
      routeBg: viewStyle.backgroundColor,
      routeClip: viewStyle.backgroundClip
    };
  })()`, 'settings button zero flash transition');
  assert.equal(settingsBtnState.transition, '0s');
  assert.equal(settingsBtnState.quietClip, 'padding-box');
  assert.equal(settingsBtnState.quietCorner, settingsBtnState.quietBeforeCorner);
  assert.equal(settingsBtnState.routeBorderWidth, '1px');
  assert.notEqual(settingsBtnState.routeBorderColor, 'rgba(0, 0, 0, 0)');
  assert.equal(settingsBtnState.routeBg, 'rgb(25, 25, 29)');
  assert.equal(settingsBtnState.routeClip, 'padding-box');
  await click('.wb-main-nav [data-route="workbench"]');
  await wait(`!document.querySelector('.wb-layout').hidden`, 'workbench restored');
  const catalogMetrics = await evaluate(`(() => {
    const active = document.querySelector('.wb-catalog .wb-item[aria-current]');
    const cs = getComputedStyle(active);
    return {
      borderColor: cs.borderTopColor,
      shadow: cs.boxShadow,
      corner: cs.cornerShape,
      beforeCorner: getComputedStyle(active, '::before').cornerShape
    };
  })()`);
  assert.notEqual(catalogMetrics.borderColor, 'rgba(0, 0, 0, 0)');
  assert.notEqual(catalogMetrics.shadow, 'none');
  assert.equal(catalogMetrics.corner, catalogMetrics.beforeCorner);

  // 7. Reduced-transparency & forced-colors checks (in dark mode with #orders-bar overlap and open #field-drawer).
  await wait(`document.querySelector('#field-drawer').dataset.open === 'true'`, 'drawer restored after route return');
  await evaluate(`document.querySelector('#orders-viewport').scrollTop = 110;`);
  await wait(`document.querySelector('#orders-viewport').hasAttribute('data-overlap')`, 'dark overlap');
  await call('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-transparency', value: 'reduce' }] });
  const darkRt = await evaluate(`(() => ({
    barBackdrop: getComputedStyle(document.querySelector('#orders-bar')).backdropFilter,
    barBg: getComputedStyle(document.querySelector('#orders-bar')).backgroundColor,
    drawerBackdrop: getComputedStyle(document.querySelector('#field-drawer')).backdropFilter,
    drawerBg: getComputedStyle(document.querySelector('#field-drawer')).backgroundColor,
    navBackdrop: getComputedStyle(document.querySelector('.glass-nav')).backdropFilter,
    navBg: getComputedStyle(document.querySelector('.glass-nav')).backgroundColor
  }))()`);
  assert.equal(darkRt.barBackdrop, 'none');
  assert.equal(rgbaAlpha(darkRt.barBg), 1);
  assert.equal(darkRt.drawerBackdrop, 'none');
  assert.equal(rgbaAlpha(darkRt.drawerBg), 1);
  assert.equal(darkRt.navBackdrop, 'none');
  assert.equal(rgbaAlpha(darkRt.navBg), 1);
  await call('Emulation.setEmulatedMedia', { features: [{ name: 'forced-colors', value: 'active' }] });
  assert.notEqual(await evaluate(`getComputedStyle(document.querySelector('input.wb-check')).appearance`), 'none');
  await call('Emulation.setEmulatedMedia', { features: [] });

  // 8. Narrow 390x844 coarse-pointer mobile layout & popover viewport containment.
  await call('Emulation.setDeviceMetricsOverride', {
    width: 390,
    height: 844,
    deviceScaleFactor: 2,
    mobile: true,
    screenWidth: 390,
    screenHeight: 844
  });
  await call('Emulation.setTouchEmulationEnabled', { enabled: true });
  await call('Page.navigate', { url: `${baseURL}/static/order-workbench.html?theme=dark` });
  await wait(`document.fonts.status === 'loaded' && document.querySelectorAll('#sample-table tbody tr').length === 10`, 'mobile layout load');
  await click('.config-pop summary');
  const mobile = await wait(`(() => {
    const pop = document.querySelector('.config-pop > .plan-facts');
    if (!pop) return false;
    const r = pop.getBoundingClientRect();
    const themeRect = document.querySelector('.wb-theme-toggle').getBoundingClientRect();
    return {
      innerWidth: window.innerWidth,
      docOverflow: document.documentElement.scrollWidth - window.innerWidth,
      barLeft: document.querySelector('#orders-bar').getBoundingClientRect().left,
      popLeft: r.left,
      popRight: r.right,
      sourceBg: getComputedStyle(document.querySelector('#source-table')).backgroundColor,
      themeSize: Math.min(themeRect.width, themeRect.height)
    };
  })()`, 'mobile popover bounds');
  assert.equal(mobile.innerWidth, 390, `Unexpected mobile innerWidth: ${JSON.stringify(mobile)}`);
  assert.ok(mobile.docOverflow <= 1, `Expected no horizontal overflow at 390px, got ${JSON.stringify(mobile)}`);
  assert.ok(mobile.popLeft >= 0 && mobile.popRight <= 390, `Popover clipped viewport: ${JSON.stringify(mobile)}`);
  assert.equal(mobile.sourceBg, 'rgba(0, 0, 0, 0)');
  assert.ok(mobile.themeSize >= 44, `Expected >=44px touch target, got ${mobile.themeSize}`);

  assert.deepEqual(cdp.runtimeErrors, []);
  assert.deepEqual(cdp.consoleErrors, []);
  assert.deepEqual(cdp.networkFailures, []);
  } catch (err) {
    err.message += `\n--- serverLog ---\n${serverLog}\n--- browserLog ---\n${browserLog.slice(-1500)}`;
    throw err;
  }
});
