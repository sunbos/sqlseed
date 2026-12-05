'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { until } = require('./chrome.cjs');

const tid = name => `[data-testid="${name}"]`;
const first = [['1','91001',1299], ['1','91002',5800], ['2','92001',8765]];
const second = [['2','92501',4507], ['1','91501',2371]];
const check = ([tenant, order]) => tid(`select-${tenant}-${order}`);
const row = ([tenant, order]) => tid(`result-row-${tenant}-${order}`);
const main = tid('main-action');
const apply = tid('confirm-apply');
const modal = tid('confirm-dialog');
const cancel = tid('cancel-plan');

async function paymentFlow(ctx) {
  const {stage, page, chrome, report, target, base, dir, out, sql, verify, connect, present, absent,
    shot, note, type, start, stopServer, origin, writeArtifact} = ctx;
  const {click, key, point, evaluate, wait, text, keyboardFocus, call, events, mouseClick} = page;
  const step = name => present(`${tid('page-step')}[data-step="${name}"]`);
  const wrap = value => String(value).replace(/[,，\s]/g, '');
  const checked = sel => evaluate(s => document.querySelector(s)?.checked, sel);
  const readChecked = () => evaluate(() => [...document.querySelectorAll('input:checked[data-testid^="select-"]')].map(n => n.dataset.testid).sort());
  const endpoint = async () => {
    const found = [...events()].reverse().find(e => e.method === 'Network.responseReceived'
      && /\/api\/workbench\/payments\/[^/]+\/state$/.test(new URL(e.params.response.url).pathname));
    assert.ok(found, 'state came from a real registered connection');
    return new URL(found.params.response.url).pathname.replace(/\/state$/, '');
  };
  const request = (route, payload, apiRoot) => evaluate(async (url, data) => {
    const response = await fetch(url, data === null ? {} : {method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify(data)});
    return {status:response.status, body:await response.json()};
  }, apiRoot + route, payload ?? null);
  const seen = async (route, since) => {
    const pathName = await endpoint() + route;
    const result = await page.response(pathName, since);
    assert.ok(result.status >= 200 && result.status < 300, JSON.stringify(result));
    return result.body;
  };
  const theme = async value => {
    if (await evaluate(() => document.documentElement.dataset.theme) !== value) await click('#theme-toggle');
    await wait(v => document.documentElement.dataset.theme === v, `theme ${value}`, value);
  };
  const photo = async name => {
    for (const mode of ['light','dark']) { await theme(mode); await shot(name + '-' + mode); }
    await theme('light');
  };
  const plan = async (orders, sum) => {
    const mark = events().length;
    await click(main);
    await step('review');
    const reviewed = await seen('/plan', mark);
    assert.equal(reviewed.count, orders.length);
    assert.equal(reviewed.total_cents, sum);
    assert.deepEqual(reviewed.orders.map(o => [o.tenant_id, o.order_id, o.amount_cents]).sort(), [...orders].sort());
    assert.ok(reviewed.orders.every(o => Boolean(o.paid_at)));
    assert.match(wrap(await text(tid('page-step'))), new RegExp(String(sum)));
    return reviewed;
  };
  const toggleOrder = async (item, keyboard = false) => {
    if (keyboard) {
      await keyboardFocus(check(item));
      await key(' ');
    } else await click(check(item));
    assert.equal(await checked(check(item)), true);
  };
  const openConfirm = async () => { await click(main); await present(modal); };
  let competingTab;
  const submit = async (items, total, double = false) => {
    await openConfirm();
    const mark = events().length;
    if (double) {
      const coordinates = await point(apply);
      await call('Fetch.enable', {patterns:[{urlPattern:'*/payments/*/apply', requestStage:'Request'}]});
      await mouseClick(coordinates);
      const paused = await until(() => events().slice(mark).find(e => e.method === 'Fetch.requestPaused'), 'first apply request');
      await mouseClick(coordinates, 2);
      assert.equal(events().slice(mark).filter(e => e.method === 'Fetch.requestPaused').length, 1);
      const sibling = await require('./chrome.cjs').attachPage(chrome.cdp);
      await sibling.call('Page.navigate', {url:origin + '/#/runs'});
      await sibling.wait(() => location.protocol === 'http:' && Boolean(document.querySelector('#app')), 'second real workbench tab');
      competingTab = sibling.evaluate(async (url,body) => {
        const response = await fetch(url,{method:'POST',headers:{'Content-Type':'application/json'},body});
        return {status:response.status, data:await response.json()};
      },paused.params.request.url,paused.params.request.postData);
      await call('Page.bringToFront');
      await call('Fetch.continueRequest', {requestId:paused.params.requestId});
    } else await click(apply);
    const receipt = await seen('/apply', mark);
    if (double) {
      await call('Fetch.disable');
      const competing = await competingTab;
      assert.equal(competing.data.id,receipt.id,JSON.stringify(competing));
      note('two independent tabs race the initial claim and receive the same run',
        {firstRun:receipt.id,secondRun:competing.data.id,secondHttpStatus:competing.status});
      assert.equal(events().slice(mark).filter(e => e.method === 'Fetch.requestPaused').length,1);
    }
    await step('audit');
    assert.match(wrap(await text(tid('page-step'))), new RegExp(String(total)));
    for (const item of items) {
      const visible = wrap(await text(row(item)));
      assert.ok(visible.includes(item[1]) && visible.includes(String(item[2])), visible);
    }
    return receipt;
  };
  const source = tid('rule-source');
  const drawer = tid('source-drawer');
  await step('select');
  await present(check(first[0]));
  const front = await evaluate((selectors) => selectors.map(sel => {
    const n = document.querySelector(sel);
    const bounds = n.getBoundingClientRect();
    const center = document.elementFromPoint(bounds.x + bounds.width/2, bounds.y + bounds.height/2);
    return {top:bounds.top, bottom:bounds.bottom, hittable:n === center || n.contains(center), viewport:innerHeight};
  }), first.map(check));
  report.geometry.firstRows = front;
  assert.ok(front.every(r => r.top >= 0 && r.bottom <= r.viewport && r.hittable), JSON.stringify(front));
  const actionInView = await evaluate(sel => {
    const button = document.querySelector(sel);
    const b = button.getBoundingClientRect();
    return b.top >= 0 && b.bottom <= innerHeight && button.contains(document.elementFromPoint(b.x+b.width/2,b.y+b.height/2));
  },main);
  assert.ok(actionInView,'primary selection action starts inside viewport');
  await photo('07-order-selection');
  await keyboardFocus(source);
  await key('Enter');
  await present(drawer);
  assert.match(await text(drawer), /ORD-v1|P2/i);
  const sourceLink = drawer + ' a[href]';
  const href = await evaluate(s => document.querySelector(s).href,sourceLink);
  assert.equal(new URL(href).origin,origin);
  const raw = await evaluate(async url => (await fetch(url)).text(),href);
  assert.match(raw,/total_cents/);
  assert.match(raw,/paid_at/);
  const oldTargets = new Set((await chrome.cdp.call('Target.getTargets')).targetInfos.map(t => t.targetId));
  await keyboardFocus(sourceLink);
  await key('Enter');
  const opened = await until(async () => (await chrome.cdp.call('Target.getTargets')).targetInfos
    .find(t => t.url === href && !oldTargets.has(t.targetId)), 'rule text opened in its local tab');
  await chrome.cdp.call('Target.closeTarget',{targetId:opened.targetId});
  await shot('08-rule-source-light');
  await key('Escape');
  await absent(drawer);
  await wait(sel => document.activeElement.matches(sel), 'source trigger regained keyboard focus', source);
  await theme('dark');
  await click(source);
  await present(drawer);
  await shot('08-rule-source-dark');
  await key('Escape');
  await absent(drawer);
  await theme('light');
  await require('./payment_edges.cjs').delayedConnection({...ctx,endpoint,tid,step});
  const apiRoot = await endpoint();
  const initial = await request('/state', null, apiRoot);
  assert.equal(initial.status, 200);
  assert.ok(initial.body.orders.some(o => !o.eligible), 'pre-existing paid rows are distinguishable');
  for (const keys of [[['2', '91001']], [['1']], [['1', '91001'], ['1','91001']]]) {
    const rejected = await request('/plan', {keys, receipt:'detail'}, apiRoot);
    assert.ok(rejected.status >= 400, JSON.stringify(rejected));
  }
  const oldPaid = initial.body.orders.find(o => !o.eligible);
  assert.ok((await request('/plan',{keys:[[oldPaid.tenant_id, oldPaid.order_id]], receipt:'detail'},apiRoot)).status >= 400);
  assert.ok((await request('/apply', {}, apiRoot)).status >= 400);
  verify('missing, duplicated, wrong-tenant and ineligible keys and unreviewed apply make zero changes', 'zero');

  for (const item of first) await toggleOrder(item, true);
  const filter = tid('tenant-filter');
  const pickTenant = async value => {
    await keyboardFocus(filter);
    // Headless Chrome displays native macOS select popups outside the CDP target.
    // Dispatch the native select change on its focused control; all payment
    // checkboxes, steps and confirmations use physical CDP input.
    await evaluate((s,v) => {
      const node = document.querySelector(s);
      node.value = v; node.dispatchEvent(new Event('change',{bubbles:true}));
    },filter,value);
  };
  await pickTenant('2');
  await absent(check(first[0]));
  assert.equal(await checked(check(first[2])),true);
  await pickTenant('');
  await present(check(first[0]));
  await type(tid('search-orders'), '92001');
  await present(check(first[2]));
  await absent(check(first[0]));
  await type(tid('search-orders'), '');
  await present(check(first[0]));
  assert.deepEqual(await readChecked(), first.map(item => `select-${item[0]}-${item[1]}`).sort());
  await click('#language-control .dropdown-btn');
  await page.clickText('[role="option"]','English');
  await wait(() => document.documentElement.lang === 'en', 'English payment workflow');
  assert.deepEqual(await readChecked(),first.map(item => `select-${item[0]}-${item[1]}`).sort());
  await shot('08b-selected-english');
  await click('#language-control .dropdown-btn');
  await page.clickText('[role="option"]','简体中文');
  await wait(() => document.documentElement.lang === 'zh-CN', 'Simplified Chinese payment workflow');
  const canceled = await plan(first,15864);
  await photo('09-review');
  const markCancel = events().length;
  await click(cancel);
  await step('select');
  await seen('/cancel',markCancel);
  assert.ok((await request('/apply', {id:canceled.id}, apiRoot)).status >= 400);
  verify('canceled plan cannot be applied', 'zero');
  for (const item of first) assert.equal(await checked(check(item)), true);
  const stale = await plan(first,15864);
  const replacement = await request('/plan',{
    keys:second.map(o => o.slice(0,2)), receipt:'detail', draft_id:stale.draft_id, revision:stale.revision,
  },apiRoot);
  assert.ok(replacement.status >= 200 && replacement.status < 300,JSON.stringify(replacement));
  assert.notEqual(replacement.body.id,stale.id);
  assert.ok((await request('/apply',{id:stale.id},apiRoot)).status >= 400);
  assert.ok((await request('/plan',{keys:first.map(o=>o.slice(0,2)),receipt:'detail',draft_id:stale.draft_id,revision:stale.revision},apiRoot)).status >= 400);
  await request('/cancel',{id:replacement.body.id},apiRoot);
  verify('superseded plan and obsolete draft revision cannot write or replace the current draft','zero');
  await click(tid('task-generic'));
  await present('[data-table="orders"]');
  await click(tid('task-payments'));
  await step('select');
  for (const item of first) if (!(await checked(check(item)))) await toggleOrder(item);
  for (const item of second) if (await checked(check(item))) await click(check(item));
  const reviewed = await plan(first,15864);
  await openConfirm();
  await shot('10-confirm-light');
  await key('Escape');
  await absent(modal);
  await theme('dark');
  await openConfirm();
  await shot('10-confirm-dark');
  await key('Escape');
  await absent(modal);
  await theme('light');
  verify('Escape from final confirmation leaves the complete fixture intact','zero');
  const receipt = await submit(first,15864,true);
  assert.ok(receipt.id);
  await photo('11-first-receipt');
  verify('first confirmed batch appends exactly three reviewed payments','first');
  const alternate = await require('./chrome.cjs').attachPage(chrome.cdp);
  await alternate.call('Page.navigate', {url:origin + '/#/runs'});
  const replay = () => alternate.evaluate(async (url, id) => {
    const res = await fetch(url,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({id})});
    return {status:res.status, data:await res.json()};
  },apiRoot + '/apply',reviewed.id);
  const replays = await Promise.all([request('/apply',{id:reviewed.id},apiRoot),replay()]);
  for (const r of replays) {
    const returned = r.body || r.data;
    assert.equal(returned.id,receipt.id,JSON.stringify(r));
  }
  await call('Page.bringToFront');
  verify('two real tabs replay the same accepted request without a second payment','first');
  note('selected rows withstand filtering, source drawer returns focus, double confirmation yields one request');
  if (stage === 3) {
    await require('./payment_recovery.cjs').readSaved({page,present,click,receipt,reviewed,report,out,dir,chrome,shot,tid,step,readChecked,writeArtifact,
      connect,target});
  } else {
    await click(tid('reuse'));
    await step('select');
  }
  assert.deepEqual(await readChecked(), []);
  for (const item of second) await toggleOrder(item);
  const next = await plan(second,6878);
  assert.notEqual(next.id,reviewed.id);
  await submit(second,6878);
  await photo('12-second-receipt');
  verify('two replacement orders append 6,878 cents to the existing 15,864 cents', 'both');

  for (const [name, declarations] of [
    ['split', [['ORD-v2','split','Two partial captures required.']]],
    ['conflict',[['ORD-v2','split','Multiple captures per order.'],['ORD-v2B','single','One capture per order.']]],
  ]) {
    const db = path.join(dir,name + '.sqlite3');
    const before = path.join(dir,name + '-base.sqlite3');
    fs.copyFileSync(base,db);
    sql(db,'CREATE TABLE sqlseed_payment_rules(rule_id TEXT, collection_mode TEXT, source_text TEXT)');
    for (const rec of declarations) sql(db, `INSERT INTO sqlseed_payment_rules VALUES (${rec.map(v => "'" + v + "'").join(',')})`);
    fs.copyFileSync(db,before);
    await connect(db);
    await present(tid('payment-capability') + '[data-status="incompatible"]');
    const root = await endpoint();
    const info = await request('/state',null,root);
    assert.equal(info.body.compatible,false);
    assert.equal(info.body.rules.length >= declarations.length,true);
    await shot('13-' + name);
    assert.ok((await request('/plan',{keys:first.map(i=>i.slice(0,2)),receipt:'detail'},root)).status >= 400);
    assert.ok((await request('/apply',{id:reviewed.id},root)).status >= 400);
    verify(name + ' rule declarations block plans and replays', 'zero', db, before);
  }
  await require('./payment_edges.cjs').transactionChecks({...ctx,first,step,request,endpoint,tid});
  if (stage === 3) await require('./payment_recovery.cjs').restartAndReconcile({...ctx,first,connect,step,plan,toggleOrder,submit,row,request,endpoint});
}
module.exports = {paymentFlow};
