'use strict';

// Real Chrome + real HTTP verification for neutral Shared Component Library (/static/design-system.html).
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

test('browser design-system: neutral tokens, sticky glass bar, 3-layer scroll, glass drawer, a11y and 390px layout', { timeout: 180000 }, async t => {
  const temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'sqlseed-ds-wb-'));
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
        e.scrollIntoView({ block: 'center', inline: 'nearest' });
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

    await call('Page.navigate', { url: `${baseURL}/static/design-system.html` });
    await wait(`document.fonts.status === 'loaded' && document.querySelectorAll('#ds-sticky-table tbody tr').length === 16`, 'design system load');

    // 1. Neutral tokens (not green #24634f/#e5ebec), glass nav, and rest sticky bar.
    const initial = await evaluate(`(() => {
      const nav = document.querySelector('.glass-nav');
      const primary = document.querySelector('#controls .wb-action.is-primary');
      const bar = document.querySelector('#ds-sticky-bar');
      const th = document.querySelector('#ds-sticky-table thead th');
      return {
        fontLoaded: document.fonts.check('500 14px "Sqlseed Rounded"'),
        theme: document.documentElement.dataset.theme,
        bodyBg: getComputedStyle(document.body).backgroundColor,
        navBackdrop: getComputedStyle(nav).backdropFilter,
        primaryBg: getComputedStyle(primary).backgroundColor,
        primaryImage: getComputedStyle(primary).backgroundImage,
        overlapAtRest: document.querySelector('#ds-sticky-viewport').hasAttribute('data-overlap'),
        barBackdropAtRest: getComputedStyle(bar).backdropFilter,
        thBg: getComputedStyle(th).backgroundColor
      };
    })()`);
    assert.equal(initial.fontLoaded, true);
    assert.equal(initial.theme, 'light');
    assert.equal(initial.bodyBg, 'rgb(255, 255, 255)');
    assert.match(initial.navBackdrop, /blur\(7px\)/);
    assert.doesNotMatch(initial.primaryImage, /36,\s*99,\s*79/);
    assert.match(initial.primaryImage, /rgb\(45,\s*46,\s*50\)/);
    assert.equal(initial.overlapAtRest, false);
    assert.equal(initial.barBackdropAtRest, 'none');
    assert.equal(initial.thBg, 'rgb(255, 255, 255)');

    // 2. Sticky attached-to-glass action bar transition + opaque th alignment + dynamic bar height.
    await evaluate(`document.querySelector('#ds-sticky-viewport').scrollTop = 120;`);
    const overlapped = await wait(`(() => {
      const vp = document.querySelector('#ds-sticky-viewport');
      if (!vp.hasAttribute('data-overlap')) return false;
      const bar = document.querySelector('#ds-sticky-bar');
      const th = document.querySelector('#ds-sticky-table thead th');
      return {
        barBackdrop: getComputedStyle(bar).backdropFilter,
        thBg: getComputedStyle(th).backgroundColor,
        barBottom: bar.getBoundingClientRect().bottom,
        thTop: th.getBoundingClientRect().top
      };
    })()`, 'sticky bar glass overlap');
    assert.match(overlapped.barBackdrop, /blur\(13px\)/);
    assert.equal(overlapped.thBg, 'rgb(255, 255, 255)');
    assert.ok(overlapped.thTop >= Math.floor(overlapped.barBottom) - 1);

    await click('#ds-sticky-bar .wb-fields-toggle');
    await wait(`!document.querySelector('#ds-sticky-fields-panel').hidden`, 'sticky fields expanded');
    const expandedHeader = await evaluate(`(() => ({
      barBottom: document.querySelector('#ds-sticky-bar').getBoundingClientRect().bottom,
      thTop: document.querySelector('#ds-sticky-table thead th').getBoundingClientRect().top
    }))()`);
    assert.ok(expandedHeader.thTop >= Math.floor(expandedHeader.barBottom) - 1);

    // 3. Three-layer exclusive scrollbar activation + ~700ms idle reset.
    await evaluate(`document.querySelector('#ds-scroll-sandbox').scrollTop = 70;`);
    const midActive = await wait(`(() => {
      if (document.body.getAttribute('data-scroll-active') !== 'orders') return false;
      const sandbox = document.querySelector('#ds-scroll-sandbox');
      const pre = document.querySelector('#disclosure .ds-nested-disclosure pre');
      return {
        midThumb: getComputedStyle(sandbox).scrollbarColor,
        jsonThumb: getComputedStyle(pre).scrollbarColor
      };
    })()`, 'orders layer active scroll');
    assert.notEqual(midActive.midThumb, midActive.jsonThumb);

    await evaluate(`document.querySelector('#disclosure .ds-nested-disclosure pre').scrollTop = 60;`);
    const jsonActive = await wait(`(() => {
      if (document.body.getAttribute('data-scroll-active') !== 'json') return false;
      const sandbox = document.querySelector('#ds-scroll-sandbox');
      const pre = document.querySelector('#disclosure .ds-nested-disclosure pre');
      return {
        midThumb: getComputedStyle(sandbox).scrollbarColor,
        jsonThumb: getComputedStyle(pre).scrollbarColor
      };
    })()`, 'json layer active scroll');
    assert.notEqual(jsonActive.jsonThumb, jsonActive.midThumb);

    await wait(`document.body.getAttribute('data-scroll-active') === null`, '700ms scroll settle', 2500);

    // 3b. Verify sticky dock + # column header size + overlap clip-path, syntax-highlighted disclosure code, graph search single clear control, and subtle summary hover.
    await evaluate(`document.querySelector('#ds-sticky-viewport').scrollTop = 180;`);
    await wait(`document.querySelector('#ds-sticky-viewport').hasAttribute('data-overlap')`, 'sticky overlap clip-path check');
    const dsRegression = await evaluate(`(() => {
      const dock = document.querySelector('.ds-sticky-viewport .wb-sticky-dock');
      const stickyBar = document.querySelector('#ds-sticky-bar.wb-sticky-bar');
      const stickyTable = document.querySelector('#ds-sticky-table');
      const th0 = stickyTable.querySelector('thead th.row-number');
      const th1 = stickyTable.querySelector('thead th:nth-of-type(2)');
      const td0 = stickyTable.querySelector('tbody td.row-number');
      const yamlPre = document.querySelector('#disclosure pre[aria-label="YAML 配置样例"]');
      const yamlFirstLine = yamlPre?.querySelector('.wb-code-line');
      const jsonPre = document.querySelector('#disclosure .ds-nested-disclosure pre');
      const searchInput = document.querySelector('#relationships .graph-search input[type="search"]');
      const clearBtn = document.querySelector('#relationships [data-graph-action="clear-search"]');
      searchInput.value = 'users';
      searchInput.dispatchEvent(new Event('input', { bubbles: true }));
      const clearBefore = clearBtn.disabled;
      clearBtn.click();
      const cancelRuleLoaded = (() => {
        const walk = rules => {
          for (const rule of rules || []) {
            if (rule.selectorText && rule.selectorText.includes('::-webkit-search-cancel-button') && rule.selectorText.includes('.wb-neutral') && rule.style.display === 'none') {
              return true;
            }
            if (rule.cssRules && walk(rule.cssRules)) return true;
          }
          return false;
        };
        for (const sheet of document.styleSheets) {
          try { if (walk(sheet.cssRules)) return true; } catch {}
        }
        return false;
      })();
      return {
        dockContainsBar: Boolean(dock && stickyBar && dock.contains(stickyBar)),
        th0Size: getComputedStyle(th0).fontSize,
        th1Size: getComputedStyle(th1).fontSize,
        td0Size: getComputedStyle(td0).fontSize,
        thClipPath: getComputedStyle(th0).clipPath,
        thTop: th0.getBoundingClientRect().top,
        barBottom: stickyBar.getBoundingClientRect().bottom,
        yamlHasCodeBlock: yamlPre?.classList.contains('wb-code-block'),
        yamlLang: yamlPre?.getAttribute('data-language'),
        yamlTokCount: yamlPre ? yamlPre.querySelectorAll('.wb-tok-key').length : 0,
        yamlLineBefore: yamlFirstLine ? getComputedStyle(yamlFirstLine, '::before').content : null,
        yamlRawStarts: yamlPre?.textContent.startsWith('provider: faker'),
        yamlHasHead: Boolean(yamlPre?.previousElementSibling?.classList.contains('wb-disclosure-code-head')),
        jsonLang: jsonPre?.getAttribute('data-language'),
        jsonTokCount: jsonPre ? jsonPre.querySelectorAll('.wb-tok-key').length : 0,
        jsonParsedProvider: JSON.parse(jsonPre.textContent).provider,
        cancelRuleLoaded,
        clearBefore,
        searchAfterClear: searchInput.value
      };
    })()`);
    await evaluate(`document.querySelector('#ds-sticky-viewport').scrollTop = 0;`);
    await wait(`!document.querySelector('#ds-sticky-viewport').hasAttribute('data-overlap')`, 'sticky overlap restored after check');
    assert.equal(dsRegression.dockContainsBar, true);
    assert.equal(dsRegression.th0Size, '13px');
    assert.equal(dsRegression.th0Size, dsRegression.th1Size);
    assert.equal(dsRegression.td0Size, '12px');
    assert.match(dsRegression.thClipPath, /inset/);
    assert.ok(dsRegression.thTop >= Math.floor(dsRegression.barBottom) - 1);
    assert.equal(dsRegression.yamlHasCodeBlock, true);
    assert.equal(dsRegression.yamlLang, 'yaml');
    assert.ok(dsRegression.yamlTokCount >= 4);
    assert.equal(dsRegression.yamlLineBefore, 'counter(code-line)');
    assert.equal(dsRegression.yamlRawStarts, true);
    assert.equal(dsRegression.yamlHasHead, true);
    assert.equal(dsRegression.jsonLang, 'json');
    assert.ok(dsRegression.jsonTokCount >= 5);
    assert.equal(dsRegression.jsonParsedProvider, 'faker');
    assert.equal(dsRegression.cancelRuleLoaded, true);
    assert.equal(dsRegression.clearBefore, false);
    assert.equal(dsRegression.searchAfterClear, '');

    await evaluate(`document.querySelector('#foundation > details > summary').scrollIntoView({ behavior: 'instant', block: 'center', inline: 'nearest' });`);
    await delay(60);
    const summaryHoverPt = await evaluate(`(() => {
      const s = document.querySelector('#foundation > details > summary');
      const r = s.getBoundingClientRect();
      return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
    })()`);
    await call('Input.dispatchMouseEvent', { type: 'mouseMoved', ...summaryHoverPt });
    const summaryHoverOpacity = await wait(`(() => {
      const s = document.querySelector('#foundation > details > summary');
      if (!s.matches(':hover')) return false;
      const op = parseFloat(getComputedStyle(s, '::before').opacity);
      return Math.abs(op - 0.025) < 0.005 ? op : false;
    })()`, 'summary gentle hover opacity', 1500);
    await call('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 0, y: 0 });
    assert.ok(Math.abs(summaryHoverOpacity - 0.025) < 0.005);

    // 4. Non-modal glass drawer open + glass tier separation + ArrowLeft grip resize + tab switch (no black underline!) + Esc close.
    await click('#layers [data-action="glass-drawer"]');
    await wait(`document.querySelector('#ds-glass-drawer').dataset.open === 'true'`, 'glass drawer open');
    const lightGlassTiers = await evaluate(`(() => {
      const nav = getComputedStyle(document.querySelector('.glass-nav'));
      const drawer = getComputedStyle(document.querySelector('#ds-glass-drawer'));
      const footer = getComputedStyle(document.querySelector('#ds-glass-drawer .inspector-footer'));
      return {
        navBackdrop: nav.backdropFilter,
        navBg: nav.backgroundColor,
        drawerBackdrop: drawer.backdropFilter,
        drawerBg: drawer.backgroundColor,
        footerBg: footer.backgroundColor,
        footerClip: footer.backgroundClip,
        footerCorner: footer.cornerShape
      };
    })()`);
    assert.match(lightGlassTiers.navBackdrop, /blur\(7px\)/);
    assert.ok(Math.abs(rgbaAlpha(lightGlassTiers.navBg) - 0.82) < 0.02, `Expected ~0.82 light nav alpha, got ${lightGlassTiers.navBg}`);
    assert.match(lightGlassTiers.drawerBackdrop, /blur\(13px\)/);
    assert.ok(Math.abs(rgbaAlpha(lightGlassTiers.drawerBg) - 0.86) < 0.02, `Expected ~0.86 light drawer alpha, got ${lightGlassTiers.drawerBg}`);
    assert.ok(Math.abs(rgbaAlpha(lightGlassTiers.footerBg) - 0.16) < 0.02, `Expected ~0.16 light footer alpha, got ${lightGlassTiers.footerBg}`);
    assert.equal(lightGlassTiers.footerClip, 'padding-box');
    const widthBefore = await evaluate(`document.querySelector('#ds-glass-drawer').getBoundingClientRect().width`);
    await evaluate(`document.querySelector('#ds-glass-drawer .edge-grip').focus();`);
    await key('ArrowLeft', 'ArrowLeft', 37);
    const widthAfter = await evaluate(`document.querySelector('#ds-glass-drawer').getBoundingClientRect().width`);
    assert.ok(widthAfter > widthBefore, `Expected grip resize wider (${widthBefore} -> ${widthAfter})`);
    await click('#ds-tab-tokens');
    const tabMetrics = await evaluate(`(() => ({
      selected: document.querySelector('#ds-tab-tokens').getAttribute('aria-selected'),
      motionMarkers: document.querySelectorAll('.field-tabs .tab-motion-marker, .field-tabs .tab-motion-surface').length,
      beforeTransform: getComputedStyle(document.querySelector('#ds-glass-drawer .field-tabs'), '::before').transform
    }))()`);
    assert.equal(tabMetrics.selected, 'true');
    assert.equal(tabMetrics.motionMarkers, 0);
    assert.notEqual(tabMetrics.beforeTransform, 'none');
    await key('Escape', 'Escape', 27);
    await wait(`document.querySelector('#ds-glass-drawer').dataset.open === 'false'`, 'glass drawer esc close');

    // 4b. Verify stepper clearance, search box unity, calendar equal height, centered SVG date-nav icons, and graph zoom clearance.
    const stepperMetrics = await evaluate(`(() => {
      const inp = document.querySelector('#ds-stepper-int');
      return {
        padRight: parseFloat(getComputedStyle(inp).paddingRight),
        height: inp.getBoundingClientRect().height
      };
    })()`);
    assert.ok(stepperMetrics.padRight >= 34, `Expected stepper paddingRight >= 34, got ${JSON.stringify(stepperMetrics)}`);
    assert.ok(stepperMetrics.height >= 39, `Expected stepper height >= 39, got ${JSON.stringify(stepperMetrics)}`);

    await evaluate(`document.querySelector('#selectall input[type="search"]').focus();`);
    const searchMetrics = await evaluate(`(() => {
      const wrap = document.querySelector('#selectall .search');
      const input = wrap.querySelector('input[type="search"]');
      const clearBtn = wrap.querySelector('.wb-search-clear');
      const style = getComputedStyle(input);
      const restClearHidden = clearBtn.hidden;
      const placeholderColor = getComputedStyle(input, '::placeholder').color;
      input.value = 'orders';
      input.dispatchEvent(new Event('input', { bubbles: true }));
      const filledClearHidden = clearBtn.hidden;
      const filledRows = document.querySelectorAll('#selectall .ds-select-table tbody tr:not([hidden])').length;
      clearBtn.click();
      const clearedVal = input.value;
      const clearedFocus = document.activeElement === input;
      const wrapRect = wrap.getBoundingClientRect();
      const inputRect = input.getBoundingClientRect();
      const gWrap = document.querySelector('#relationships .graph-search');
      const gInput = gWrap.querySelector('input[type="search"]');
      const gStyle = getComputedStyle(gInput);
      const gWrapRect = gWrap.getBoundingClientRect();
      const gInputRect = gInput.getBoundingClientRect();
      const afterClearHidden = clearBtn.hidden;
      return {
        inputOutline: style.outlineStyle,
        inputBg: style.backgroundColor,
        inputBorderTop: style.borderTopWidth,
        inputWidth: inputRect.width,
        inputHeight: inputRect.height,
        wrapWidth: wrapRect.width,
        wrapHeight: wrapRect.height,
        inputRadius: parseFloat(style.borderTopLeftRadius),
        inputCorner: style.cornerShape,
        gWrapWidth: gWrapRect.width,
        gWrapHeight: gWrapRect.height,
        gInputWidth: gInputRect.width,
        gInputHeight: gInputRect.height,
        gInputRadius: parseFloat(gStyle.borderTopLeftRadius),
        gInputCorner: gStyle.cornerShape,
        wrapOutline: getComputedStyle(wrap).outlineStyle,
        placeholderColor,
        restClearHidden,
        filledClearHidden,
        filledRows,
        clearedVal,
        clearedFocus,
        afterClearHidden
      };
    })()`);
    assert.equal(searchMetrics.inputOutline, 'none');
    assert.equal(searchMetrics.inputBg, 'rgba(0, 0, 0, 0)');
    assert.equal(searchMetrics.inputBorderTop, '0px');
    assert.ok(searchMetrics.inputWidth >= 180, `Expected search input to fill container, got ${JSON.stringify(searchMetrics)}`);
    assert.ok(
      Math.abs(searchMetrics.wrapWidth - searchMetrics.inputWidth) <= 2 && Math.abs(searchMetrics.wrapHeight - searchMetrics.inputHeight) <= 2,
      `Expected .search input to match wrapper box, got ${JSON.stringify(searchMetrics)}`
    );
    assert.ok(searchMetrics.inputRadius >= 8, `Expected rounded .search input corners, got ${searchMetrics.inputRadius}`);
    assert.ok(
      Math.abs(searchMetrics.gWrapWidth - searchMetrics.gInputWidth) <= 2 && Math.abs(searchMetrics.gWrapHeight - searchMetrics.gInputHeight) <= 2,
      `Expected .graph-search input to match wrapper box, got ${JSON.stringify(searchMetrics)}`
    );
    assert.ok(searchMetrics.gInputRadius >= 8, `Expected rounded .graph-search input corners, got ${searchMetrics.gInputRadius}`);
    if (searchMetrics.inputCorner !== undefined) {
      assert.equal(searchMetrics.inputCorner, 'superellipse(1.25)');
      assert.equal(searchMetrics.gInputCorner, 'superellipse(1.25)');
    }
    const gTopPt = await evaluate(`(() => {
      const gWrap = document.querySelector('#relationships .graph-search');
      gWrap.scrollIntoView({ behavior: 'instant', block: 'center', inline: 'nearest' });
      const r = gWrap.getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.top + 3 };
    })()`);
    await call('Input.dispatchMouseEvent', { type: 'mousePressed', ...gTopPt, button: 'left', clickCount: 1 });
    await call('Input.dispatchMouseEvent', { type: 'mouseReleased', ...gTopPt, button: 'left', clickCount: 1 });
    assert.equal(await evaluate(`document.activeElement === document.querySelector('#relationships .graph-search input[type="search"]')`), true);
    assert.equal(searchMetrics.placeholderColor, 'rgb(122, 124, 132)');
    assert.equal(searchMetrics.restClearHidden, true);
    assert.equal(searchMetrics.filledClearHidden, false);
    assert.equal(searchMetrics.filledRows, 1);
    assert.equal(searchMetrics.clearedVal, '');
    assert.equal(searchMetrics.clearedFocus, true);
    assert.equal(searchMetrics.afterClearHidden, true);
    await evaluate(`(() => {
      const input = document.querySelector('#selectall input[type="search"]');
      input.focus();
      input.value = 'users';
      input.dispatchEvent(new Event('input', { bubbles: true }));
    })()`);
    await key('Escape', 'Escape', 27);
    assert.equal(await evaluate(`document.querySelector('#selectall input[type="search"]').value`), '');

    const dateMetrics = await evaluate(`(() => {
      const inp = document.querySelector('#pickers .wb-date-input-label input[type="text"]');
      const trg = document.querySelector('#pickers .wb-date-trigger');
      return {
        inputPadLeft: parseFloat(getComputedStyle(inp).paddingLeft),
        inputHeight: inp.getBoundingClientRect().height,
        triggerHeight: trg.getBoundingClientRect().height
      };
    })()`);
    assert.ok(dateMetrics.inputPadLeft >= 10, `Expected date input left padding >= 10, got ${dateMetrics.inputPadLeft}`);
    assert.ok(Math.abs(dateMetrics.inputHeight - dateMetrics.triggerHeight) <= 1, `Expected equal date height, got ${JSON.stringify(dateMetrics)}`);
    await click('#pickers .wb-date-trigger');
    const navSvgCount = await wait(`document.querySelectorAll('.wb-date-nav svg').length`, 'calendar nav svgs');
    assert.equal(navSvgCount, 4);
    const datePopupMetrics = await evaluate(`(() => {
      const dialog = getComputedStyle(document.querySelector('.wb-date-dialog'));
      const day = getComputedStyle(document.querySelector('.wb-date-day'));
      const y = document.querySelector('.wb-date-jump input:not([data-calendar-month])');
      const m = document.querySelector('.wb-date-jump input[data-calendar-month]');
      const btn = document.querySelector('.wb-date-jump .wb-date-action');
      return {
        dialogBackdrop: dialog.backdropFilter,
        dialogBg: dialog.backgroundColor,
        dayCorner: day.cornerShape,
        dayClip: day.backgroundClip,
        yH: y.getBoundingClientRect().height,
        mH: m.getBoundingClientRect().height,
        btnH: btn.getBoundingClientRect().height
      };
    })()`);
    assert.match(datePopupMetrics.dialogBackdrop, /blur\(7px\)/);
    assert.ok(Math.abs(rgbaAlpha(datePopupMetrics.dialogBg) - 0.92) < 0.02, `Expected ~0.92 date dialog alpha, got ${datePopupMetrics.dialogBg}`);
    assert.equal(datePopupMetrics.dayClip, 'padding-box');
    assert.ok(
      Math.abs(datePopupMetrics.yH - datePopupMetrics.btnH) <= 0.5 && Math.abs(datePopupMetrics.mH - datePopupMetrics.btnH) <= 0.5,
      `Expected equal calendar jump heights, got ${JSON.stringify(datePopupMetrics)}`
    );
    const monthJumpState = await evaluate(`(() => {
      const m = document.querySelector('.wb-date-jump input[data-calendar-month]');
      const err = document.querySelector('.wb-date-dialog [role="alert"]');
      m.value = '15';
      m.dispatchEvent(new Event('input', { bubbles: true }));
      const liveInvalid = m.getAttribute('aria-invalid');
      const liveErr = err ? err.textContent : '';
      m.dispatchEvent(new Event('blur'));
      const clampedHigh = m.value;
      const highInvalid = m.getAttribute('aria-invalid');
      m.value = '0';
      m.dispatchEvent(new Event('input', { bubbles: true }));
      m.dispatchEvent(new Event('blur'));
      return { liveInvalid, liveErr, clampedHigh, highInvalid, clampedLow: m.value };
    })()`);
    assert.equal(monthJumpState.liveInvalid, 'true');
    assert.match(monthJumpState.liveErr, /1.*12/);
    assert.equal(monthJumpState.clampedHigh, '12');
    assert.equal(monthJumpState.highInvalid, null);
    assert.equal(monthJumpState.clampedLow, '1');
    await key('Escape', 'Escape', 27);
    await wait(`!document.querySelector('.wb-date-dialog')`, 'calendar close');

    const zoomMetrics = await evaluate(`(() => {
      const inp = document.querySelector('#relationships .graph-zoom-input');
      const pct = inp.parentElement.querySelector('span[aria-hidden="true"]');
      inp.value = '96.71';
      return {
        height: inp.getBoundingClientRect().height,
        padRight: parseFloat(getComputedStyle(inp).paddingRight),
        inputRight: inp.getBoundingClientRect().right,
        pctLeft: pct.getBoundingClientRect().left
      };
    })()`);
    assert.ok(Math.abs(zoomMetrics.height - 28) <= 0.5, `Expected 28px zoom input height, got ${JSON.stringify(zoomMetrics)}`);
    assert.ok(zoomMetrics.padRight >= 24, `Expected zoom paddingRight >= 24, got ${JSON.stringify(zoomMetrics)}`);
    assert.ok(zoomMetrics.pctLeft > zoomMetrics.inputRight - zoomMetrics.padRight, `Zoom % collides with text area: ${JSON.stringify(zoomMetrics)}`);

    // 4c. Schema graph controls, inset focus ring on .ds-sticky-viewport, and disclosure padding + collapse divider retention.
    const graphMetrics = await evaluate(`(() => {
      const fit = document.querySelector('#relationships .graph-tools button[data-graph-action="fit"]');
      const zoomIn = document.querySelector('#relationships .graph-tools button[data-graph-action="zoom-in"]');
      const filters = document.querySelector('#relationships .graph-filters');
      const indicator = filters.querySelector('.graph-filter-indicator');
      const filterBtn = filters.querySelector('button');
      const focusReadable = document.querySelector('#relationships [data-graph-action="focus-readable"]');
      const fitStyle = getComputedStyle(fit);
      const zoomInStyle = getComputedStyle(zoomIn);
      const readableStyle = getComputedStyle(focusReadable);
      return {
        fitPressed: fit.getAttribute('aria-pressed'),
        fitBg: fitStyle.backgroundColor,
        fitBorder: fitStyle.borderTopColor,
        fitShadow: fitStyle.boxShadow,
        fitColor: fitStyle.color,
        zoomInBg: zoomInStyle.backgroundColor,
        zoomInBorder: zoomInStyle.borderTopColor,
        zoomInShadow: zoomInStyle.boxShadow,
        filtersRadius: parseFloat(getComputedStyle(filters).borderTopLeftRadius),
        indicatorRadius: parseFloat(getComputedStyle(indicator).borderTopLeftRadius),
        filterBtnRadius: parseFloat(getComputedStyle(filterBtn).borderTopLeftRadius),
        readableRadius: parseFloat(readableStyle.borderTopLeftRadius),
        readableBorderWidth: readableStyle.borderTopWidth,
        readableBorderColor: readableStyle.borderTopColor,
        readableClip: readableStyle.backgroundClip,
        readableBeforeContent: getComputedStyle(focusReadable, '::before').content
      };
    })()`);
    assert.equal(graphMetrics.fitPressed, 'true');
    assert.notEqual(graphMetrics.fitBg, graphMetrics.zoomInBg);
    assert.notEqual(graphMetrics.fitBorder, graphMetrics.zoomInBorder);
    assert.match(graphMetrics.fitShadow, /inset/);
    assert.doesNotMatch(graphMetrics.zoomInShadow, /inset/);
    assert.equal(graphMetrics.fitColor, 'rgb(34, 35, 40)');
    assert.equal(graphMetrics.filtersRadius, 13);
    assert.equal(graphMetrics.indicatorRadius, 9);
    assert.equal(graphMetrics.filterBtnRadius, 9);
    assert.ok(graphMetrics.filtersRadius > graphMetrics.indicatorRadius && graphMetrics.filtersRadius > graphMetrics.filterBtnRadius);
    assert.equal(graphMetrics.readableRadius, 8);
    assert.equal(graphMetrics.readableBorderWidth, '1px');
    assert.notEqual(graphMetrics.readableBorderColor, 'rgba(0, 0, 0, 0)');
    assert.equal(graphMetrics.readableClip, 'padding-box');
    assert.equal(graphMetrics.readableBeforeContent, '""');

    // Verify :active (via real mousePressed) and [data-wb-pressed] on graph controls.
    const zoomInPt = await evaluate(`(() => {
      const el = document.querySelector('#relationships .graph-tools button[data-graph-action="zoom-in"]');
      el.scrollIntoView({ block: 'center', inline: 'nearest' });
      const r = el.getBoundingClientRect();
      return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
    })()`);
    await call('Input.dispatchMouseEvent', { type: 'mousePressed', ...zoomInPt, button: 'left', clickCount: 1 });
    const activeZoomIn = await evaluate(`(() => {
      const el = document.querySelector('#relationships .graph-tools button[data-graph-action="zoom-in"]');
      return {
        beforeOpacity: getComputedStyle(el, '::before').opacity,
        shadow: getComputedStyle(el).boxShadow
      };
    })()`);
    await call('Input.dispatchMouseEvent', { type: 'mouseReleased', ...zoomInPt, button: 'left', clickCount: 1 });
    assert.ok(parseFloat(activeZoomIn.beforeOpacity) > 0, `Expected non-zero ::before opacity on :active, got ${activeZoomIn.beforeOpacity}`);
    assert.match(activeZoomIn.shadow, /inset/);
    await click('#relationships .graph-tools button[data-graph-action="fit"]');
    await wait(`document.querySelector('#relationships .graph-tools button[data-graph-action="fit"]').getAttribute('aria-pressed') === 'true'`, 'graph fit restored');

    const pressedReadable = await evaluate(`(() => {
      const el = document.querySelector('#relationships [data-graph-action="focus-readable"]');
      const restOpacity = getComputedStyle(el, '::before').opacity;
      el.setAttribute('data-wb-pressed', '');
      const pressedOpacity = getComputedStyle(el, '::before').opacity;
      const pressedShadow = getComputedStyle(el).boxShadow;
      el.removeAttribute('data-wb-pressed');
      return { restOpacity, pressedOpacity, pressedShadow };
    })()`);
    assert.equal(pressedReadable.restOpacity, '0');
    assert.ok(parseFloat(pressedReadable.pressedOpacity) > 0);
    assert.match(pressedReadable.pressedShadow, /inset/);

    // Verify .ds-sticky-viewport keyboard :focus-visible inset outlineOffset (-2px) with zero border and paddingTop.
    await evaluate(`document.querySelector('#numbers .ds-notes > summary').focus();`);
    await key('Tab', 'Tab', 9);
    const stickyFocus = await wait(`(() => {
      const vp = document.querySelector('#ds-sticky-viewport');
      if (document.activeElement !== vp) return false;
      const cs = getComputedStyle(vp);
      return {
        focusVisible: vp.matches(':focus-visible'),
        outlineStyle: cs.outlineStyle,
        outlineOffset: cs.outlineOffset,
        borderWidth: cs.borderTopWidth,
        padTop: parseFloat(cs.paddingTop)
      };
    })()`, 'sticky viewport keyboard focus-visible');
    assert.equal(stickyFocus.focusVisible, true);
    assert.notEqual(stickyFocus.outlineStyle, 'none');
    assert.equal(stickyFocus.outlineOffset, '-2px');
    assert.equal(stickyFocus.borderWidth, '0px');
    assert.equal(stickyFocus.padTop, 0);

    // Disclosure .wb-disclosure-body > p padding & collapse t=0ms divider retention.
    const disclosureCheck = await evaluate(`(() => {
      const p = document.querySelector('#disclosure details.wb-disclosure-card .wb-disclosure-body > p');
      const pStyle = getComputedStyle(p);
      const openCard = document.querySelectorAll('#disclosure details.wb-disclosure-card')[1];
      const summary = openCard.querySelector(':scope > summary');
      const before = {
        open: openCard.open,
        borderBottomWidth: getComputedStyle(summary).borderBottomWidth,
        borderBottomColor: getComputedStyle(summary).borderBottomColor,
        radiusBottomLeft: getComputedStyle(summary).borderBottomLeftRadius
      };
      summary.click();
      const atZero = {
        open: openCard.open,
        borderBottomWidth: getComputedStyle(summary).borderBottomWidth,
        borderBottomColor: getComputedStyle(summary).borderBottomColor,
        radiusBottomLeft: getComputedStyle(summary).borderBottomLeftRadius
      };
      return {
        padTop: parseFloat(pStyle.paddingTop),
        padLeft: parseFloat(pStyle.paddingLeft),
        padRight: parseFloat(pStyle.paddingRight),
        before,
        atZero
      };
    })()`);
    assert.ok(disclosureCheck.padTop >= 12, `Expected disclosure body p paddingTop >= 12, got ${disclosureCheck.padTop}`);
    assert.ok(disclosureCheck.padLeft >= 14 && disclosureCheck.padRight >= 14, `Expected horizontal padding >= 14, got ${JSON.stringify(disclosureCheck)}`);
    assert.equal(disclosureCheck.before.open, true);
    assert.equal(disclosureCheck.before.borderBottomWidth, '1px');
    assert.notEqual(disclosureCheck.before.borderBottomColor, 'rgba(0, 0, 0, 0)');
    assert.equal(disclosureCheck.atZero.open, false);
    assert.equal(disclosureCheck.atZero.borderBottomWidth, '1px');
    assert.notEqual(disclosureCheck.atZero.borderBottomColor, 'rgba(0, 0, 0, 0)');
    assert.equal(disclosureCheck.atZero.radiusBottomLeft, '0px');
    const afterSettle = await wait(`(() => {
      const summary = document.querySelectorAll('#disclosure details.wb-disclosure-card')[1].querySelector(':scope > summary');
      const cs = getComputedStyle(summary);
      if (cs.borderBottomColor !== 'rgba(0, 0, 0, 0)' || parseFloat(cs.borderBottomLeftRadius) <= 0) {
        return false;
      }
      return {
        borderBottomColor: cs.borderBottomColor,
        radiusBottomLeft: parseFloat(cs.borderBottomLeftRadius)
      };
    })()`, 'disclosure collapse transition settle', 2500);
    assert.equal(afterSettle.borderBottomColor, 'rgba(0, 0, 0, 0)');
    assert.ok(afterSettle.radiusBottomLeft > 0);
    await evaluate(`document.querySelectorAll('#disclosure details.wb-disclosure-card')[1].querySelector(':scope > summary').click();`);

    // 5. Light -> Dark switch (zero transition flash), dark nested contrast, glass tiers, superellipse, RT, forced-colors.
    await evaluate(`(() => {
      window.__dsThemeTrace = { sawSwitching: false, summaryTransition: null };
      const observer = new MutationObserver(() => {
        if (document.documentElement.hasAttribute('data-theme-switching')) {
          window.__dsThemeTrace.sawSwitching = true;
          const summary = document.querySelector('#foundation > details > summary');
          if (summary) window.__dsThemeTrace.summaryTransition = getComputedStyle(summary).transitionDuration;
          observer.disconnect();
        }
      });
      observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme-switching'] });
    })()`);
    await click('.wb-theme-toggle');
    await wait(`!document.documentElement.hasAttribute('data-theme-switching')`, 'theme switch freeze settle');
    const darkColors = await evaluate(`(() => ({
      theme: document.documentElement.dataset.theme,
      bodyBg: getComputedStyle(document.body).backgroundColor,
      primaryImage: getComputedStyle(document.querySelector('#controls .wb-action.is-primary')).backgroundImage,
      primaryDisabledBg: getComputedStyle(document.querySelector('#controls .wb-action.is-primary:disabled')).backgroundColor,
      primaryDisabledOpacity: getComputedStyle(document.querySelector('#controls .wb-action.is-primary:disabled')).opacity,
      btnStateLayer: getComputedStyle(document.querySelector('#controls .btn.primary'), '::before').content,
      pressedShadow: getComputedStyle(document.querySelector('#controls .btn[aria-pressed="true"]')).boxShadow,
      shortcutRadius: getComputedStyle(document.querySelector('#controls .table-graph-shortcut')).borderTopLeftRadius,
      navBorder: getComputedStyle(document.querySelector('.glass-nav')).borderTopColor,
      inputBorder: getComputedStyle(document.querySelector('#controls .wb-input')).borderTopColor,
      notesBorderWidth: getComputedStyle(document.querySelector('#foundation > details')).borderTopWidth,
      notesOverflow: getComputedStyle(document.querySelector('#foundation > details')).overflowY,
      stickyViewportBorderWidth: getComputedStyle(document.querySelector('.ds-sticky-viewport')).borderTopWidth,
      stickyViewportPadTop: parseFloat(getComputedStyle(document.querySelector('.ds-sticky-viewport')).paddingTop),
      nested: {
        sectionBg: getComputedStyle(document.querySelector('#foundation')).backgroundColor,
        themeBandBg: getComputedStyle(document.querySelector('.ds-theme-band')).backgroundColor,
        readingTableBg: getComputedStyle(document.querySelector('.ds-reading-table')).backgroundColor,
        readingThBg: getComputedStyle(document.querySelector('.ds-reading-table thead th')).backgroundColor,
        selectPanelBg: getComputedStyle(document.querySelector('.ds-select-panel')).backgroundColor,
        selectToolbarBg: getComputedStyle(document.querySelector('.ds-select-toolbar')).backgroundColor,
        sandboxBg: getComputedStyle(document.querySelector('.ds-scroll-sandbox')).backgroundColor,
        navBtnBg: getComputedStyle(document.querySelector('.ds-nav .btn.small')).backgroundColor,
        navBtnClip: getComputedStyle(document.querySelector('.ds-nav .btn.small')).backgroundClip,
        navBtnShadow: getComputedStyle(document.querySelector('.ds-nav .btn.small')).boxShadow
      },
      graphFitBg: getComputedStyle(document.querySelector('#relationships .graph-tools button[data-graph-action="fit"]')).backgroundColor,
      graphZoomInBg: getComputedStyle(document.querySelector('#relationships .graph-tools button[data-graph-action="zoom-in"]')).backgroundColor,
      graphFitBorder: getComputedStyle(document.querySelector('#relationships .graph-tools button[data-graph-action="fit"]')).borderTopColor,
      graphFitShadow: getComputedStyle(document.querySelector('#relationships .graph-tools button[data-graph-action="fit"]')).boxShadow,
      darkStatusDots: Object.fromEntries(['paid', 'pending', 'shipped', 'refunded'].map(status => [
        status,
        getComputedStyle(document.querySelector(\`#controls .status-value[data-value="\${status}"] i\`)).backgroundColor
      ])),
      shapes: [
        getComputedStyle(document.querySelector('#controls .wb-input')).cornerShape,
        getComputedStyle(document.querySelector('#controls .table-graph-shortcut')).cornerShape,
        getComputedStyle(document.querySelector('#ds-stepper-int')).cornerShape,
        getComputedStyle(document.querySelector('.wb-number-control:has(#ds-stepper-int) .wb-number-actions button')).cornerShape,
        getComputedStyle(document.querySelector('#pickers .dropdown-btn')).cornerShape,
        getComputedStyle(document.querySelector('#pickers .wb-date-input-label input')).cornerShape,
        getComputedStyle(document.querySelector('#pickers .wb-date-trigger')).cornerShape,
        getComputedStyle(document.querySelector('#selectall .search')).cornerShape,
        getComputedStyle(document.querySelector('#controls .wb-action.is-quiet')).cornerShape,
        getComputedStyle(document.querySelector('#controls .wb-action.is-quiet'), '::before').cornerShape,
        getComputedStyle(document.querySelector('#foundation > details')).cornerShape,
        getComputedStyle(document.querySelector('#foundation > details > summary')).cornerShape,
        getComputedStyle(document.querySelector('#foundation > details > summary'), '::before').cornerShape,
        getComputedStyle(document.querySelector('#controls .status-value')).cornerShape,
        getComputedStyle(document.querySelector('#controls .wb-guide-stages')).cornerShape,
        getComputedStyle(document.querySelector('#controls .wb-guide-stages > .segment-indicator')).cornerShape,
        getComputedStyle(document.querySelector('#controls .wb-guide-stages button')).cornerShape,
        getComputedStyle(document.querySelector('#relationships .graph-tools button')).cornerShape,
        getComputedStyle(document.querySelector('#relationships .graph-filters')).cornerShape,
        getComputedStyle(document.querySelector('#relationships .graph-filters > .graph-filter-indicator')).cornerShape,
        getComputedStyle(document.querySelector('#relationships .graph-filters button')).cornerShape,
        getComputedStyle(document.querySelector('#relationships .path-modes button')).cornerShape,
        getComputedStyle(document.querySelector('#relationships [data-graph-action="focus-readable"]')).cornerShape,
        getComputedStyle(document.querySelector('#relationships [data-graph-action="clear-search"]')).cornerShape,
        getComputedStyle(document.querySelector('#relationships .graph-zoom-input')).cornerShape
      ],
      trace: window.__dsThemeTrace
    }))()`);
    // Compare date-day cornerShape captured above alongside dark shapes without mutating the baseline check.
    darkColors.shapes.push(datePopupMetrics.dayCorner);
    assert.equal(darkColors.theme, 'dark');
    assert.equal(darkColors.bodyBg, 'rgb(18, 18, 21)');
    assert.match(darkColors.primaryImage, /rgb\(231,\s*231,\s*233\)/);
    assert.notEqual(darkColors.primaryDisabledBg, 'rgba(0, 0, 0, 0)');
    assert.equal(darkColors.primaryDisabledBg, 'rgba(255, 255, 255, 0.14)');
    assert.equal(darkColors.primaryDisabledOpacity, '1');
    assert.equal(darkColors.btnStateLayer, '""');
    assert.match(darkColors.pressedShadow, /inset/);
    assert.equal(darkColors.shortcutRadius, '10px');
    assert.equal(darkColors.navBorder, 'rgba(255, 255, 255, 0.11)');
    assert.equal(darkColors.inputBorder, 'rgba(255, 255, 255, 0.11)');
    assert.equal(darkColors.notesBorderWidth, '1px');
    assert.equal(darkColors.notesOverflow, 'clip');
    assert.equal(darkColors.stickyViewportBorderWidth, '0px');
    assert.equal(darkColors.stickyViewportPadTop, 0);
    assert.equal(new Set(darkColors.shapes).size, 1);
    if (darkColors.shapes[0] !== undefined) {
      assert.equal(darkColors.shapes[0], 'superellipse(1.25)');
    }
    assert.equal(darkColors.trace.sawSwitching, true);
    assert.equal(darkColors.trace.summaryTransition, '0s');

    // Dark nested card hierarchy contrast.
    assert.equal(darkColors.nested.sectionBg, 'rgb(25, 25, 29)');
    assert.equal(darkColors.nested.themeBandBg, 'rgb(32, 32, 37)');
    assert.equal(darkColors.nested.readingTableBg, 'rgb(32, 32, 37)');
    assert.equal(darkColors.nested.readingThBg, 'rgb(32, 32, 37)');
    assert.equal(darkColors.nested.selectPanelBg, 'rgb(32, 32, 37)');
    assert.equal(darkColors.nested.selectToolbarBg, 'rgb(27, 27, 32)');
    assert.equal(darkColors.nested.sandboxBg, 'rgb(19, 19, 23)');
    assert.equal(darkColors.nested.navBtnBg, 'rgb(45, 46, 53)');
    assert.equal(darkColors.nested.navBtnClip, 'padding-box');
    assert.notEqual(darkColors.nested.navBtnShadow, 'none');
    assert.notEqual(darkColors.nested.themeBandBg, darkColors.nested.sectionBg);
    assert.notEqual(darkColors.nested.selectToolbarBg, darkColors.nested.selectPanelBg);
    assert.notEqual(darkColors.nested.sandboxBg, darkColors.nested.sectionBg);
    assert.notEqual(darkColors.nested.navBtnBg, darkColors.bodyBg);

    // Dark .wb-schema-graph selected button state and dark status dot colors.
    assert.notEqual(darkColors.graphFitBg, darkColors.graphZoomInBg);
    assert.equal(darkColors.graphFitBorder, 'rgba(255, 255, 255, 0.14)');
    assert.match(darkColors.graphFitShadow, /inset/);
    assert.equal(darkColors.darkStatusDots.paid, 'rgb(158, 219, 169)');
    assert.equal(darkColors.darkStatusDots.pending, 'rgb(232, 198, 104)');
    assert.equal(darkColors.darkStatusDots.shipped, 'rgb(141, 197, 234)');
    assert.equal(darkColors.darkStatusDots.refunded, 'rgb(235, 153, 174)');
    assert.equal(new Set(Object.values(darkColors.darkStatusDots)).size, 4);

    // Dark modal (.wb-modal .close + .wb-drawer) glass tier & superellipse coverage.
    await click('#layers .ds-row button:nth-child(3)');
    const yamlModal = await wait(`(() => {
      const modalEl = document.querySelector('.wb-modal');
      const closeBtn = modalEl?.querySelector('.close');
      if (!modalEl || !closeBtn) return false;
      const ms = getComputedStyle(modalEl);
      const cs = getComputedStyle(closeBtn);
      return {
        backdrop: ms.backdropFilter,
        bg: ms.backgroundColor,
        closeCorner: cs.cornerShape,
        closeClip: cs.backgroundClip
      };
    })()`, 'dark yaml modal glass & close button');
    assert.match(yamlModal.backdrop, /blur\(7px\)/);
    assert.ok(Math.abs(rgbaAlpha(yamlModal.bg) - 0.92) < 0.02, `Expected ~0.92 dark modal alpha, got ${yamlModal.bg}`);
    assert.equal(yamlModal.closeClip, 'padding-box');
    assert.equal(yamlModal.closeCorner, darkColors.shapes[0]);
    const yamlEditorCheck = await evaluate(`(() => {
      const editor = document.querySelector('.wb-modal .wb-code-editor');
      const ta = editor?.querySelector('textarea');
      const pre = editor?.querySelector('pre.wb-code-highlight');
      const firstLine = pre?.querySelector('.wb-code-line');
      const activeGutter = [...(editor?.querySelectorAll('.wb-code-gutter-num.is-active') || [])].map(n => n.textContent);
      ta.focus();
      ta.setSelectionRange(0, 0);
      return {
        hasEditor: Boolean(editor),
        taBg: ta ? getComputedStyle(ta).backgroundColor : null,
        taColor: ta ? getComputedStyle(ta).color : null,
        tokCount: pre ? pre.querySelectorAll('.wb-tok-key').length : 0,
        preLineBefore: firstLine ? getComputedStyle(firstLine, '::before').content : null,
        gutterCount: editor ? editor.querySelectorAll('.wb-code-gutter-num').length : 0,
        activeGutter
      };
    })()`);
    assert.equal(yamlEditorCheck.hasEditor, true);
    assert.equal(yamlEditorCheck.taBg, 'rgba(0, 0, 0, 0)');
    assert.equal(yamlEditorCheck.taColor, 'rgba(0, 0, 0, 0)');
    assert.ok(yamlEditorCheck.tokCount >= 5);
    assert.equal(yamlEditorCheck.preLineBefore, 'none');
    assert.equal(yamlEditorCheck.gutterCount, 9);
    assert.deepEqual(yamlEditorCheck.activeGutter, ['1']);
    await key('Tab', 'Tab', 9);
    assert.match(await evaluate(`document.querySelector('.wb-modal .wb-code-editor textarea').value`), /^  provider: faker/);
    await key('Escape', 'Escape', 27);
    await wait(`!document.querySelector('.wb-modal')`, 'dark yaml modal close');

    await click('#layers .ds-row button:nth-child(4)');
    const darkDrawerModal = await wait(`(() => {
      const drw = document.querySelector('.wb-drawer');
      if (!drw) return false;
      const ds = getComputedStyle(drw);
      return { backdrop: ds.backdropFilter, bg: ds.backgroundColor };
    })()`, 'dark modal rule drawer');
    assert.match(darkDrawerModal.backdrop, /blur\(7px\)/);
    assert.ok(Math.abs(rgbaAlpha(darkDrawerModal.bg) - 0.92) < 0.02, `Expected ~0.92 dark .wb-drawer alpha, got ${darkDrawerModal.bg}`);
    await click('.wb-drawer .dropdown-btn');
    await wait(`document.querySelectorAll('.dropdown-popup .dropdown-item').length >= 2`, 'rule dropdown open');
    await evaluate(`(() => {
      const item = [...document.querySelectorAll('.dropdown-popup .dropdown-item')].find(el => el.textContent.includes('小数'));
      if (!item) throw new Error('Decimal option missing');
      item.click();
    })()`);
    const drawerDecimalState = await evaluate(`(() => {
      const num = document.querySelector('.wb-drawer input[type="number"]');
      const err = document.querySelector('#ds-minimum-error');
      const apply = document.querySelector('.wb-drawer .primary');
      num.value = '1.5';
      num.dispatchEvent(new Event('input', { bubbles: true }));
      const validErr = err.textContent;
      const validInvalid = num.getAttribute('aria-invalid');
      const validDisabled = apply.disabled;
      num.value = '';
      num.dispatchEvent(new Event('input', { bubbles: true }));
      return {
        step: num.step,
        validErr,
        validInvalid,
        validDisabled,
        badErr: err.textContent,
        badInvalid: num.getAttribute('aria-invalid'),
        badDisabled: apply.disabled
      };
    })()`);
    assert.equal(drawerDecimalState.step, 'any');
    assert.equal(drawerDecimalState.validErr, '');
    assert.equal(drawerDecimalState.validInvalid, null);
    assert.equal(drawerDecimalState.validDisabled, false);
    assert.match(drawerDecimalState.badErr, /可含小数/);
    assert.doesNotMatch(drawerDecimalState.badErr, /整数/);
    assert.equal(drawerDecimalState.badInvalid, 'true');
    assert.equal(drawerDecimalState.badDisabled, true);
    await key('Escape', 'Escape', 27);
    await wait(`!document.querySelector('.wb-drawer')`, 'dark modal rule drawer close');

    // Open #ds-glass-drawer + locale dropdown simultaneously for dark glass tier + dark RT checks.
    await click('#layers [data-action="glass-drawer"]');
    await wait(`document.querySelector('#ds-glass-drawer').dataset.open === 'true'`, 'dark glass drawer open');
    await click('#pickers .dropdown-btn[aria-label="数据语言与地区"]');
    const darkLayers = await wait(`(() => {
      const pop = document.querySelector('.dropdown-popup');
      if (!pop) return false;
      const nav = getComputedStyle(document.querySelector('.glass-nav'));
      const drawer = getComputedStyle(document.querySelector('#ds-glass-drawer'));
      const footer = getComputedStyle(document.querySelector('#ds-glass-drawer .inspector-footer'));
      const popStyle = getComputedStyle(pop);
      const itemStyle = getComputedStyle(pop.querySelector('.dropdown-item'));
      const scrollBtnStyle = getComputedStyle(pop.querySelector('.dropdown-scroll-button'));
      return {
        navBackdrop: nav.backdropFilter,
        navBg: nav.backgroundColor,
        drawerBackdrop: drawer.backdropFilter,
        drawerBg: drawer.backgroundColor,
        footerBg: footer.backgroundColor,
        footerCorner: footer.cornerShape,
        popCorner: popStyle.cornerShape,
        itemCorner: itemStyle.cornerShape,
        scrollBtnCorner: scrollBtnStyle.cornerShape,
        scrollBtnClip: scrollBtnStyle.backgroundClip
      };
    })()`, 'dark glass drawer + dropdown popup');
    assert.match(darkLayers.navBackdrop, /blur\(7px\)/);
    assert.ok(Math.abs(rgbaAlpha(darkLayers.navBg) - 0.82) < 0.02, `Expected ~0.82 dark nav alpha, got ${darkLayers.navBg}`);
    assert.match(darkLayers.drawerBackdrop, /blur\(13px\)/);
    assert.ok(Math.abs(rgbaAlpha(darkLayers.drawerBg) - 0.86) < 0.02, `Expected ~0.86 dark drawer alpha, got ${darkLayers.drawerBg}`);
    assert.ok(Math.abs(rgbaAlpha(darkLayers.footerBg) - 0.16) < 0.02, `Expected ~0.16 dark footer alpha, got ${darkLayers.footerBg}`);
    assert.equal(darkLayers.footerCorner, darkColors.shapes[0]);
    assert.equal(darkLayers.popCorner, darkColors.shapes[0]);
    assert.equal(darkLayers.itemCorner, darkColors.shapes[0]);
    assert.equal(darkLayers.scrollBtnCorner, darkColors.shapes[0]);
    assert.equal(darkLayers.scrollBtnClip, 'padding-box');

    await call('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-transparency', value: 'reduce' }] });
    const darkRt = await evaluate(`(() => ({
      navBackdrop: getComputedStyle(document.querySelector('.glass-nav')).backdropFilter,
      navBg: getComputedStyle(document.querySelector('.glass-nav')).backgroundColor,
      drawerBackdrop: getComputedStyle(document.querySelector('#ds-glass-drawer')).backdropFilter,
      drawerBg: getComputedStyle(document.querySelector('#ds-glass-drawer')).backgroundColor,
      popBackdrop: getComputedStyle(document.querySelector('.dropdown-popup')).backdropFilter,
      popBg: getComputedStyle(document.querySelector('.dropdown-popup')).backgroundColor,
      footerBg: getComputedStyle(document.querySelector('#ds-glass-drawer .inspector-footer')).backgroundColor
    }))()`);
    assert.equal(darkRt.navBackdrop, 'none');
    assert.equal(rgbaAlpha(darkRt.navBg), 1);
    assert.equal(darkRt.drawerBackdrop, 'none');
    assert.equal(rgbaAlpha(darkRt.drawerBg), 1);
    assert.equal(darkRt.popBackdrop, 'none');
    assert.equal(rgbaAlpha(darkRt.popBg), 1);
    assert.equal(rgbaAlpha(darkRt.footerBg), 1);
    await key('Escape', 'Escape', 27);
    await wait(`!document.querySelector('.dropdown-popup')`, 'dropdown esc close');
    await key('Escape', 'Escape', 27);
    await wait(`document.querySelector('#ds-glass-drawer').dataset.open === 'false'`, 'dark glass drawer esc close');

    await call('Emulation.setEmulatedMedia', { features: [{ name: 'forced-colors', value: 'active' }] });
    assert.notEqual(await evaluate(`getComputedStyle(document.querySelector('#controls input.wb-check')).appearance`), 'none');
    const forcedDisclosures = await evaluate(`(() => {
      const cards = [...document.querySelectorAll('#disclosure details.wb-disclosure-card')];
      const closedCard = cards[0];
      const openCard = cards[1];
      const closedSummary = getComputedStyle(closedCard.querySelector(':scope > summary'));
      const openSummary = getComputedStyle(openCard.querySelector(':scope > summary'));
      const refBtn = getComputedStyle(document.querySelector('#controls .btn:not(.primary):not(.text)'));
      const primaryAfter = getComputedStyle(document.querySelector('#controls .wb-action.is-primary:enabled'), '::after');
      return {
        bodyBg: getComputedStyle(document.body).backgroundColor,
        refBtnBg: refBtn.backgroundColor,
        refBtnColor: refBtn.color,
        closedCardBg: getComputedStyle(closedCard).backgroundColor,
        closedSummaryBg: closedSummary.backgroundColor,
        closedSummaryColor: closedSummary.color,
        closedBorderTop: closedSummary.borderTopWidth,
        closedBorderBottom: closedSummary.borderBottomWidth,
        openCardBg: getComputedStyle(openCard).backgroundColor,
        openSummaryBg: openSummary.backgroundColor,
        openSummaryColor: openSummary.color,
        openBorderBottom: openSummary.borderBottomWidth,
        openBorderBottomColor: openSummary.borderBottomColor,
        primaryAfterCorner: primaryAfter.cornerShape
      };
    })()`);
    assert.equal(rgbaAlpha(forcedDisclosures.closedCardBg), 1);
    assert.equal(forcedDisclosures.closedCardBg, forcedDisclosures.bodyBg);
    assert.equal(forcedDisclosures.closedSummaryBg, forcedDisclosures.refBtnBg);
    assert.equal(forcedDisclosures.closedSummaryColor, forcedDisclosures.refBtnColor);
    assert.equal(forcedDisclosures.closedBorderTop, '0px');
    assert.equal(forcedDisclosures.closedBorderBottom, '0px');
    assert.equal(rgbaAlpha(forcedDisclosures.openCardBg), 1);
    assert.equal(forcedDisclosures.openCardBg, forcedDisclosures.bodyBg);
    assert.equal(forcedDisclosures.openSummaryBg, forcedDisclosures.refBtnBg);
    assert.equal(forcedDisclosures.openSummaryColor, forcedDisclosures.refBtnColor);
    assert.equal(forcedDisclosures.openBorderBottom, '1px');
    assert.equal(forcedDisclosures.openBorderBottomColor, forcedDisclosures.refBtnColor);
    assert.equal(forcedDisclosures.primaryAfterCorner, darkColors.shapes[0]);
    await call('Emulation.setEmulatedMedia', { features: [] });

    // 6. Narrow 390x844 coarse-pointer layout + ?theme=dark preview + disabled stepper shadow removal.
    await call('Emulation.setDeviceMetricsOverride', {
      width: 390,
      height: 844,
      deviceScaleFactor: 2,
      mobile: true,
      screenWidth: 390,
      screenHeight: 844
    });
    await call('Emulation.setTouchEmulationEnabled', { enabled: true });
    await call('Page.navigate', { url: `${baseURL}/static/design-system.html?theme=dark` });
    await wait(`document.fonts.status === 'loaded' && document.querySelectorAll('#ds-sticky-table tbody tr').length === 16`, 'mobile design system load');
    await click('.connection-peek summary');
    const mobile = await wait(`(() => {
      const pop = document.querySelector('.connection-summary');
      if (!pop) return false;
      const r = pop.getBoundingClientRect();
      const themeRect = document.querySelector('.wb-theme-toggle').getBoundingClientRect();
      const disabledBtns = [...document.querySelectorAll('.wb-number-control:has(#ds-stepper-disabled) .wb-number-actions button:disabled')].map(btn => {
        const cs = getComputedStyle(btn);
        return { shadow: cs.boxShadow, clip: cs.backgroundClip, corner: cs.cornerShape };
      });
      const enabledBtn = document.querySelector('.wb-number-control:has(#ds-stepper-int) .wb-number-actions button');
      const enabledStyle = getComputedStyle(enabledBtn);
      const selectSearchWrap = document.querySelector('#selectall .search');
      const selectSearchInput = selectSearchWrap.querySelector('input[type="search"]');
      return {
        theme: document.documentElement.dataset.theme,
        innerWidth: window.innerWidth,
        docOverflow: document.documentElement.scrollWidth - window.innerWidth,
        popLeft: r.left,
        popRight: r.right,
        themeSize: Math.min(themeRect.width, themeRect.height),
        inputCorner: getComputedStyle(document.querySelector('#controls .wb-input')).cornerShape,
        disabledBtns,
        enabledBtnShadow: enabledStyle.boxShadow,
        enabledBtnMinHeight: parseFloat(enabledStyle.minHeight),
        selectSearchDisplay: getComputedStyle(selectSearchWrap).display,
        selectSearchWidth: selectSearchWrap.getBoundingClientRect().width,
        selectPlaceholderDark: getComputedStyle(selectSearchInput, '::placeholder').color
      };
    })()`, 'mobile connection popover');
    assert.equal(mobile.theme, 'dark');
    assert.equal(mobile.innerWidth, 390);
    assert.ok(mobile.docOverflow <= 1, `Expected zero overflow at 390px, got ${JSON.stringify(mobile)}`);
    assert.ok(mobile.popLeft >= 0 && mobile.popRight <= 390, `Connection popover clipped: ${JSON.stringify(mobile)}`);
    assert.ok(mobile.themeSize >= 44, `Expected >=44px touch target, got ${mobile.themeSize}`);
    assert.equal(mobile.disabledBtns.length, 2);
    for (const btn of mobile.disabledBtns) {
      assert.equal(btn.shadow, 'none');
      assert.equal(btn.clip, 'padding-box');
      assert.equal(btn.corner, mobile.inputCorner);
    }
    assert.notEqual(mobile.enabledBtnShadow, 'none');
    assert.ok(mobile.enabledBtnMinHeight >= 44);
    assert.equal(mobile.selectSearchDisplay, 'flex');
    assert.ok(mobile.selectSearchWidth >= 180, `Expected search box visible on 390px, got ${mobile.selectSearchWidth}`);
    assert.equal(mobile.selectPlaceholderDark, 'rgb(138, 141, 152)');

    assert.deepEqual(cdp.runtimeErrors, []);
    assert.deepEqual(cdp.consoleErrors, []);
    assert.deepEqual(cdp.networkFailures, []);
  } catch (err) {
    err.message += `\n--- serverLog ---\n${serverLog}\n--- browserLog ---\n${browserLog.slice(-1500)}`;
    throw err;
  }
});
