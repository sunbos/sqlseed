'use strict';

// Browser actions use native input via a private CDP pipe. Database setup and
// independent verification run outside the Web service, using separate files.
const assert = require('node:assert/strict');
const { execFileSync, spawn } = require('node:child_process');
const { once } = require('node:events');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');
const { attachPage, launchChrome, until } = require('./chrome.cjs');

const repo = path.resolve(__dirname, '../../../..');
const python = process.env.PYTHON || 'python';
const executable = process.platform === 'win32' ? 'sqlseed-web.exe' : 'sqlseed-web';
const binary = process.env.SQLSEED_WEB_BIN || (path.isAbsolute(python) ? path.join(path.dirname(python), executable) : executable);
const stage = Number(process.env.PAYMENT_STAGE || 3);
const out = path.resolve(process.env.BROWSER_ARTIFACTS || 'browser-artifacts/payment');
const tid = name => `[data-testid="${name}"]`;
const paymentEntry = tid('task-payments');
const genericEntry = tid('task-generic');
const capability = status => `${tid('payment-capability')}[data-status="${status}"]`;

async function stop(child) {
  if (!child?.pid || child.exitCode !== null || child.signalCode !== null) return;
  const ended = once(child, 'exit');
  child.kill('SIGTERM');
  const timeout = setTimeout(() => child.kill('SIGKILL'), 8000);
  try { await ended; } finally { clearTimeout(timeout); }
}

test('installed workbench payment task against disposable SQLite', {timeout: 900000}, async t => {
  assert.ok([1, 2, 3].includes(stage));
  fs.mkdirSync(out, {recursive: true});
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'sqlseed-payment-browser-')));
  const base = path.join(dir, 'baseline.sqlite3');
  const target = path.join(dir, 'fulfillment.sqlite3');
  const other = path.join(dir, 'simple.sqlite3');
  const env = {
    PATH: process.env.PATH,
    ...(process.env.LD_LIBRARY_PATH ? {LD_LIBRARY_PATH: process.env.LD_LIBRARY_PATH} : {}),
    HOME: dir, TMPDIR: dir, LANG: 'C.UTF-8', PYTHONUNBUFFERED: '1',
    SQLSEED_WEB_SETTINGS_PATH: path.join(dir, 'settings.json'),
    SQLSEED_WEB_WORKSPACE_PATH: path.join(dir, 'workspace.sqlite3'),
    SQLSEED_CACHE_DIR: path.join(dir, 'cache'),
  };
  const py = (args, cwd = dir) => execFileSync(python, args, {env, cwd, encoding:'utf8', timeout:30000}).trim();
  const sql = (db, statement) => JSON.parse(py(['-c',
    'import sys, sqlite3, json; db=sqlite3.connect(sys.argv[1]); print(json.dumps(db.execute(sys.argv[2]).fetchall())); db.commit(); db.close()',
    db, statement]));
  const report = {stage, checks: [], sql: {}, geometry: {}, chrome: null};
  const note = (event, details = {}) => {
    report.checks.push({event, ...details});
    console.log('PASS', event);
  };
  const verify = (label, state, database = target, baseline = base) => {
    report.sql[label] = JSON.parse(py([path.join(__dirname, 'payment_sqlite.py'), baseline, database, state]));
    note(label, {rows:report.sql[label].new_payment_count, cents:report.sql[label].new_payment_sum_cents});
  };
  const writeArtifact = (filename, contents) => fs.writeFileSync(path.join(out, filename), contents);
  let server, chrome, page, origin;
  let serverLog = '', chromeLog = '';
  t.after(async () => {
    if (page) {
      report.http = page.events().filter(e => e.method === 'Network.responseReceived')
        .map(({params: {response:r}}) => ({url:new URL(r.url).pathname, status:r.status}));
      report.console = page.events().filter(e => e.method === 'Runtime.consoleAPICalled')
        .map(({params}) => ({level:params.type,message:params.args.map(a => a.value || a.description).join(' ')}));
      report.jsErrors = page.events().filter(e => e.method === 'Runtime.exceptionThrown')
        .map(e => e.params.exceptionDetails.exception?.description || e.params.exceptionDetails.text);
    }
    await Promise.all([stop(server), stop(chrome?.child)]);
    writeArtifact('summary.json', JSON.stringify(report, null, 2) + '\n');
    writeArtifact('server.log', serverLog.replaceAll(dir, '<temporary>'));
    writeArtifact('chrome.log', chromeLog.replaceAll(dir, '<temporary>'));
    fs.rmSync(dir, {recursive:true, force:true});
  });
  async function start(port = 0) {
    let log = '', launchError;
    server = spawn(binary, ['--port', String(port)], {cwd:dir, env, stdio:['ignore','pipe','pipe']});
    server.on('error', error => { launchError = error; });
    for (const stream of [server.stdout, server.stderr]) stream.on('data', chunk => { log += chunk; serverLog += chunk; });
    origin = await until(async () => {
      if (launchError) throw launchError;
      if (server.exitCode !== null) throw new Error('Server exited: ' + log);
      const url = log.match(/http:\/\/127\.0\.0\.1:\d+/)?.[0];
      if (!url) return false;
      try { return (await fetch(url)).ok && url; } catch { return false; }
    }, 'isolated sqlseed-web console entry point', 30000);
  }
  try {
    py(['-m', 'examples.scenario_lab.build', '--output', base], repo);
    py(['-c', 'import sys,sqlite3,pathlib; db=sqlite3.connect(sys.argv[1]); db.executescript(pathlib.Path(sys.argv[2]).read_text()); db.close()',
      base, path.join(repo, 'examples/scenario_lab/payment_orders.sql')]);
    fs.copyFileSync(base, target);
    sql(other, 'CREATE TABLE incompatible (id INTEGER PRIMARY KEY)');
    await start();
    chrome = launchChrome(dir);
    chrome.child.stderr.on('data', chunk => { chromeLog += chunk; });
    report.chrome = (await chrome.cdp.call('Browser.getVersion')).product;
    page = await attachPage(chrome.cdp);
    const {call, click, evaluate, key, keyboardFocus, wait, viewport, text} = page;
    const present = selector => wait(sel => Boolean(document.querySelector(sel)?.getClientRects().length),
      'visible ' + selector, selector);
    const absent = selector => wait(sel => !document.querySelector(sel)?.getClientRects().length, 'dismissed ' + selector, selector);
    const shot = name => page.snapshot(out, name);
    const type = async (sel, value) => {
      await click(sel);
      await key('KeyA', process.platform === 'darwin' ? 4 : 2, ['selectAll']);
      await wait(s => document.activeElement === document.querySelector(s), 'active text input ' + sel, sel);
      await call('Input.insertText', {text:value});
      await wait((s, v) => document.querySelector(s)?.value === v, 'native input received text ' + sel, sel, value);
    };
    const connect = async db => {
      const mark = page.events().length;
      await click('#connection-button');
      await present('.connection-modal');
      await page.response('/api/connections', mark);
      await type('input[name="db_path"]', db);
      await click('.connection-footer .primary');
      await absent('.connection-modal');
    };
    const dimensions = async (name, width, height) => {
      const metrics = await evaluate(() => {
        const root = document.documentElement;
        const rect = document.querySelector('.glass-nav').getBoundingClientRect();
        return {width:innerWidth, height:innerHeight, documentWidth:root.scrollWidth,
          navLeft:rect.left, navRight:innerWidth - rect.right, overflowing:[...document.querySelectorAll('body *')]
          .filter(n => n.getBoundingClientRect().right > screen.width + 1 && n.getBoundingClientRect().width > 0)
          .slice(0,12).map(n => ({tag:n.tagName, id:n.id, class:n.className, right:n.getBoundingClientRect().right}))};
      });
      report.geometry[name] = metrics;
      assert.deepEqual([metrics.width, metrics.height], [width, height]);
      assert.ok(metrics.documentWidth <= width + 1, 'page horizontal overflow: ' + JSON.stringify(metrics));
      assert.ok(Math.abs(metrics.navLeft - metrics.navRight) <= 16,'shell margins differ by more than a scrollbar: ' + JSON.stringify(metrics));
    };
    await viewport(983, 868);
    await call('Page.addScriptToEvaluateOnNewDocument', {source:"localStorage.setItem('sqlseed.ui.language','zh-CN');"});
    await call('Page.navigate', {url:origin + '/#/workbench'});
    await present(paymentEntry);
    await keyboardFocus(paymentEntry);
    await key('Enter');
    if (stage === 2) {
      await connect(target);
      await present(capability('compatible'));
    } else {
      await present(capability('disconnected'));
      await shot('01-light-disconnected');
      await connect(other);
      await present(capability('incompatible'));
      const unavailable = await text(capability('incompatible'));
      assert.match(unavailable, /orders|payments/i, unavailable);
      await shot('02-light-incompatible');
      await connect(target);
      await present(capability('compatible'));
      await dimensions('desktop', 983, 868);
      await shot('03-light-compatible');
      await click(genericEntry);
      await present('[data-table="shipment_items"]');
      await click('[data-table="shipment_items"] .wb-table-name');
      await present('[data-rule-column="shipment_id"]');
      await present('[data-rule-column="order_id"]');
      assert.equal(await evaluate(() => document.querySelectorAll('.wb-table-entry[data-table]').length), 24);
      await shot('04-light-three-column-fk');
      await click(paymentEntry);
      await present(capability('compatible'));
      await click('#theme-toggle');
      await wait(() => document.documentElement.dataset.theme === 'dark', 'dark theme');
      await shot('05-dark-compatible');
      await viewport(390, 844, true);
      await call('Emulation.setEmulatedMedia', {features:[
        {name:'forced-colors', value:'active'}, {name:'prefers-reduced-motion', value:'reduce'},
        {name:'prefers-reduced-transparency', value:'reduce'},
      ]});
      assert.deepEqual(await evaluate(() => ['(forced-colors: active)','(prefers-reduced-motion: reduce)','(prefers-reduced-transparency: reduce)'].map(q => matchMedia(q).matches)),
        [true, true, true]);
      await dimensions('mobile', 390, 844);
      await shot('06-mobile-forced-reduced');
      await call('Emulation.setEmulatedMedia', {features:[]});
      await viewport(983, 868);
      await click('#theme-toggle');
      await wait(() => document.documentElement.dataset.theme === 'light', 'light theme');
      assert.deepEqual(sql(other, 'SELECT * FROM incompatible'), []);
      verify('discovery, target switch, schema browse and back leave all 24 tables intact', 'zero');
      assert.deepEqual(page.events().filter(e => e.method === 'Runtime.exceptionThrown'), []);
      note('real task entry and three-column foreign-key schema, light/dark and mobile forced colors/reduced motion');
    }
    if (stage >= 2) {
      await require('./payment_flow.cjs').paymentFlow({stage, page, chrome, report, target, base, dir, out, sql, verify,
        connect, present, absent, shot, note, type, start, stopServer:() => stop(server), origin, writeArtifact});
    }
    const jsErrors = page.events().filter(e => e.method === 'Runtime.exceptionThrown');
    assert.deepEqual(jsErrors, []);
    const consoleErrors = page.events().filter(e => e.method === 'Runtime.consoleAPICalled' && e.params.type === 'error');
    assert.deepEqual(consoleErrors, []);
    const external = page.events().filter(e => e.method === 'Network.requestWillBeSent' &&
      /^https?:/.test(e.params.request.url) && new URL(e.params.request.url).origin !== origin);
    assert.deepEqual(external, []);
    report.passed = true;
  } catch (error) {
    report.passed = false;
    report.failure = String(error.stack);
    if (page) {
      try {
        await page.snapshot(out, 'failure');
        writeArtifact('failure.txt', String(await page.text('body')));
      } catch { /* Keep the original error. */ }
    }
    throw error;
  }
});
