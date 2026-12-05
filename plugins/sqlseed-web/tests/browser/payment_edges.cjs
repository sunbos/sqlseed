'use strict';

const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const { until } = require('./chrome.cjs');

// These targets are isolated copies. Triggers inject ordinary SQLite statement
// failures and reconciliation failures without adding a production test switch.
async function transactionChecks(ctx) {
  const {dir, base, first, connect, step, request, endpoint, sql, verify, shot, page, present, tid} = ctx;
  const keys = first.map(o => o.slice(0,2));
  for (const [name, trigger] of [
    ['second-write-fails', "CREATE TRIGGER fail_second BEFORE INSERT ON payments WHEN NEW.order_id=91002 BEGIN SELECT RAISE(ABORT, 'synthetic second payment failure'); END"],
    ['wrong-before-commit', "CREATE TRIGGER change_first AFTER INSERT ON payments WHEN NEW.order_id=91001 BEGIN UPDATE payments SET amount_cents=amount_cents+1 WHERE id=NEW.id; END"],
  ]) {
    const target = path.join(dir,name + '.sqlite3');
    fs.copyFileSync(base,target);
    sql(target,trigger);
    await connect(target);
    await step('select');
    const root = await endpoint();
    const planned = await request('/plan',{keys,receipt:'detail'},root);
    assert.equal(planned.status,200,JSON.stringify(planned));
    const applied = await request('/apply',{id:planned.body.id},root);
    if (applied.status < 400) {
      const run = await until(async () => {
        const current = await request('/runs/' + applied.body.id,null,root);
        return current.body.status === 'error' && current.body;
      },'rolled-back background run ' + name);
      assert.ok(!run.committed);
    }
    verify(name + ' rolls back all rows and all SQLite sequence effects','zero',target);
  }
  const interrupted = path.join(dir,'lost-ack.sqlite3');
  fs.copyFileSync(base,interrupted);
  await connect(interrupted);
  await step('select');
  const root = await endpoint();
  const prepared = await request('/plan',{keys,receipt:'detail'},root);
  assert.equal(prepared.status,200);
  const applyPath = root + '/apply';
  const mark = page.events().length;
  await page.call('Fetch.enable',{patterns:[{urlPattern:'*' + applyPath,requestStage:'Response'}]});
  try {
    await page.evaluate((url,id) => {
      window.__paymentAck = 'pending';
      fetch(url,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({id})})
        .then(() => {window.__paymentAck = 'received';},() => {window.__paymentAck = 'lost';});
    },applyPath,prepared.body.id);
    const response = await until(() => page.events().slice(mark).find(e => e.method === 'Fetch.requestPaused'),'accepted apply response');
    assert.equal(response.params.responseStatusCode,202);
    await page.call('Fetch.failRequest',{requestId:response.params.requestId,errorReason:'ConnectionReset'});
    await page.wait(() => window.__paymentAck === 'lost','client observed a lost apply response');
  } finally {
    await page.call('Fetch.disable');
  }
  const retry = await request('/apply',{id:prepared.body.id},root);
  assert.equal(retry.status,202);
  assert.equal(retry.body.id,prepared.body.id);
  await until(async () => (await request('/runs/' + retry.body.id,null,root)).body.status === 'done','same accepted payment run completes');
  verify('lost acceptance response and retried plan produce exactly one reviewed batch','first',interrupted);
  const many = path.join(dir,'long-orders.sqlite3');
  fs.copyFileSync(base,many);
  sql(many,`WITH RECURSIVE n(i) AS (VALUES(1) UNION ALL SELECT i+1 FROM n WHERE i<45)
    INSERT INTO orders(id,tenant_id,customer_id,shipping_address_id,order_no,status,ordered_at,promised_at,paid_at,subtotal_cents)
    SELECT 93000+i,1,1021,1031,'SCROLL-' || i,'paid','2027-01-01 10:00:00','2027-01-05 18:00:00','2027-01-01 10:05:00',100+i FROM n`);
  await connect(many);
  await step('select');
  const list = tid('select-1-91001');
  await present(list);
  const coordinates = await page.point(list);
  const measure = () => page.evaluate(sel => {
    let host = document.querySelector(sel);
    while (host && !(host.scrollHeight > host.clientHeight + 10 && /auto|scroll/.test(getComputedStyle(host).overflowY))) host = host.parentElement;
    if (!host) host = document.scrollingElement;
    const header = host.querySelector('thead th');
    const rect = header?.getBoundingClientRect();
    return {offset:host.scrollTop, name:host.className, height:host.clientHeight, header:rect?.top,
      hostTop:host.getBoundingClientRect().top, hitTop:rect ? header.contains(document.elementFromPoint(rect.left+10,rect.top+10)) : false,
      page:document.scrollingElement.scrollTop, count:document.querySelectorAll('[data-testid^="select-"]').length};
  },list);
  const before = await measure();
  assert.ok(before.count >= 40,JSON.stringify(before));
  await page.call('Input.dispatchMouseEvent', {type:'mouseWheel',x:coordinates.x,y:coordinates.y,deltaX:0,deltaY:400});
  const after = await until(async () => {
    const next = await measure();
    return next.offset > before.offset && next;
  },'real wheel movement inside the payment order list');
  assert.equal(after.page,before.page,'scrolling the order list leaves the page in place');
  assert.ok(Math.abs(after.header-before.header)<=1 && after.hitTop,'column header remains pinned and hit-testable');
  await shot('17-actual-long-order-scroll');
  ctx.note('45 additional real orders exercise native wheel scrolling',{before,after});
}

async function delayedConnection(ctx) {
  const {page, base, dir, target, connect, endpoint, tid, step, verify} = ctx;
  const other = path.join(dir,'other-fulfillment.sqlite3');
  fs.copyFileSync(base,other);
  const oldRoot = await endpoint();
  const mark = page.events().length;
  await page.call('Fetch.enable', {patterns:[{urlPattern:'*' + oldRoot + '/state*', requestStage:'Response'}]});
  try {
    await page.click(tid('task-generic'));
    await page.wait(() => Boolean(document.querySelector('[data-table="orders"]')), 'generic task mounted');
    await page.click(tid('task-payments'));
    const paused = await until(() => page.events().slice(mark).find(e => e.method === 'Fetch.requestPaused'), 'old target response');
    await connect(other);
    await step('select');
    const freshRoot = await endpoint();
    assert.notEqual(freshRoot,oldRoot);
    const before = await page.text(tid('payment-capability'));
    await page.call('Fetch.continueResponse',{requestId:paused.params.requestId});
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    assert.equal(await page.text(tid('payment-capability')),before);
    verify('delayed response from the first registered target cannot write the new target','zero',other);
  } finally {
    await page.call('Fetch.disable');
  }
  await connect(target);
  await step('select');
}

module.exports = {transactionChecks, delayedConnection};
