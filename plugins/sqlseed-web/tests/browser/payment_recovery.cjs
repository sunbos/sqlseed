'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { until } = require('./chrome.cjs');
const tid = name => `[data-testid="${name}"]`;

async function openRun({click, present, id}) {
  await click('#nav [data-page="runs"]');
  await present(`[data-run-id="${id}"]`);
  await click(`[data-run-id="${id}"]`);
  await click(`a[href*="task=payments"][href*="run=${id}"]`);
}

async function reload(page) {
  const token = await page.evaluate(() => {
    const value = crypto.randomUUID();
    window.__paymentBrowserDocument = value;
    return value;
  });
  await page.call('Page.reload');
  await until(async () => {
    try { return (await page.evaluate(() => window.__paymentBrowserDocument)) !== token; }
    catch (err) {
      if (/context/i.test(err.message)) return false;
      throw err;
    }
  }, 'fresh page document');
}

async function readSaved(ctx) {
  const {page, chrome, present, click, receipt, reviewed, step, shot, report, dir, writeArtifact} = ctx;
  const downloadDir = path.join(dir, 'downloads');
  fs.mkdirSync(downloadDir);
  await chrome.cdp.call('Browser.setDownloadBehavior', {behavior:'allow', downloadPath:downloadDir, eventsEnabled:true});
  for (const [control, extension] of [['receipt-download','json'],['yaml-download','yaml']]) {
    const before = new Set(fs.readdirSync(downloadDir));
    await click(tid(control));
    const filename = await until(() => fs.readdirSync(downloadDir).find(name => !before.has(name) && name.endsWith('.' + extension)), 'completed browser download ' + extension);
    const contents = fs.readFileSync(path.join(downloadDir, filename), 'utf8');
    if (extension === 'json') {
      const saved = JSON.parse(contents);
      const facts = saved.committed_snapshot || saved.snapshot || saved;
      assert.equal(facts.committed_total_cents ?? facts.total_cents, 15864);
      assert.equal(facts.count ?? facts.rows.length, 3);
      for (const entry of [['1','91001',1299],['1','91002',5800],['2','92001',8765]]) {
        const item = (facts.rows || facts.orders).find(r => r.tenant_id === entry[0] && r.order_id === entry[1]);
        assert.equal(item.expected_cents ?? item.amount_cents, entry[2]);
      }
    } else {
      for (const expected of ['91001','91002','92001']) assert.match(contents,new RegExp(expected));
    }
    writeArtifact('download-' + control + '.' + extension,contents);
  }
  await click('#connection-button');
  await present('.connection-modal');
  await page.clickText('.connection-modal .segmented button','PostgreSQL');
  await present('input[name="host"]');
  await page.clickText('.connection-modal .segmented button','SQLite');
  await present('input[name="db_path"]');
  await click('.connection-fields button');
  const pathBox = '.connection-file-path input';
  const folder = path.join(dir,'browse-folder');
  fs.mkdirSync(folder);
  // Start from the isolated temporary HOME, open a directory, then return.
  await page.wait(sel => Boolean(document.querySelector(sel)?.value), 'file picker start',pathBox);
  await click(pathBox);
  await page.key('KeyA',process.platform === 'darwin' ? 4 : 2,['selectAll']);
  await page.call('Input.insertText',{text:dir});
  await page.key('Enter');
  await page.clickText('.connection-file.directory','browse-folder');
  await page.wait((sel,val) => document.querySelector(sel)?.value === val,'child directory',pathBox,folder);
  await click('.connection-file-path button:last-of-type');
  await page.wait((sel,val) => document.querySelector(sel)?.value === val,'parent directory',pathBox,dir);
  await page.key('Escape');
  await step('audit');
  await click('#nav [data-page="settings"]');
  await click('#settings-tab-appearance');
  await present('#settings-appearance');
  await click('#settings-tab-ai');
  await click('.settings-storage summary');
  assert.ok(await page.evaluate(() => document.querySelector('.settings-storage').open));
  await click('.settings-storage summary');
  assert.equal(await page.evaluate(() => document.querySelector('.settings-storage').open),false);
  await click('#nav [data-page="configs"]');
  const link = `a[href*="task=payments"][href*="draft=${reviewed.draft_id}"]`;
  await present(link);
  await shot('14-saved-configuration');
  async function newEmptyDraft() {
    const mark = page.events().length;
    await click(tid('reuse'));
    const response = await until(() => page.events().slice(mark).find(e => e.method === 'Network.responseReceived' &&
      new URL(e.params.response.url).pathname.endsWith('/reuse')), 'persisted empty draft creation');
    const fresh = await page.response(new URL(response.params.response.url).pathname,mark);
    assert.ok(fresh.status >= 200 && fresh.status < 300);
    assert.notEqual(fresh.body.draft_id,reviewed.draft_id);
    assert.deepEqual(fresh.body.keys,[]);
    assert.equal(fresh.body.receipt,reviewed.receipt);
    await present(tid('search-orders'));
    assert.deepEqual(await ctx.readChecked(),[]);
    assert.ok(await page.evaluate(s=>document.querySelector(s).disabled,tid('main-action')));
    return fresh.body.draft_id;
  }
  const opening = page.events().length;
  await click(link);
  await present(tid('reuse'));
  const savedContent = await page.text(tid('page-step'));
  for (const order of ['91001','91002','92001']) assert.ok(savedContent.includes(order),savedContent);
  assert.equal(page.events().slice(opening).some(e => e.method === 'Network.requestWillBeSent' &&
    e.params.request.method === 'POST'),false,'opening a saved configuration is read-only');
  await shot('14b-read-only-saved-scope');
  const fromConfig = await newEmptyDraft();
  await click('#nav [data-page="configs"]');
  await click(link);
  await present(tid('reuse'));
  for (const order of ['91001','91002','92001']) assert.ok((await page.text(tid('page-step'))).includes(order));
  await openRun({click,present,id:receipt.id});
  await step('audit');
  await reload(page);
  await step('audit');
  await shot('15-restored-receipt');
  const fromRun = await newEmptyDraft();
  assert.notEqual(fromConfig,fromRun);
  report.checks.push({event:'receipt and YAML downloaded and validated, saved config and receipt open from their official navigation'});
}

async function restartAndReconcile(ctx) {
  const {page, dir, target, base, connect, plan, step, toggleOrder, submit, first, shot, sql, verify, origin,
    stopServer, start, present, row, note} = ctx;
  const {click, wait, text} = page;
  const mismatch = path.join(dir,'postcommit-drift.sqlite3');
  fs.copyFileSync(base,mismatch);
  await connect(mismatch);
  await step('select');
  for (const item of first) await toggleOrder(item);
  await plan(first,15864);
  const receipt = await submit(first,15864);
  verify('independent drift target initially commits the same reviewed three payments','first',mismatch);
  sql(mismatch,"UPDATE payments SET amount_cents=5801 WHERE tenant_id=1 AND order_id=91002 AND status='captured'");
  verify('external one-cent change affects only 91002 in its own fixture','mismatch',mismatch);
  const previousURL = await page.evaluate(() => location.href);
  await stopServer();
  await start(Number(new URL(origin).port));
  await reload(page);
  await step('audit');
  await openRun({click,present,id:receipt.id});
  await step('audit');
  assert.match((await text('body')).replace(/[,，]/g,''), /15864/);
  const explicitTarget = await page.evaluate(sel => Boolean(document.querySelector(sel)?.disabled), tid('reconcile'));
  if (explicitTarget) {
    await connect(mismatch);
    await present(tid('payment-capability') + '[data-status="compatible"]');
    await openRun({click,present,id:receipt.id});
    await step('audit');
  }
  await click(tid('reconcile'));
  await wait(sel => {
    const r = document.querySelector(sel)?.innerText?.replace(/[,，\s]/g,'');
    return r && r.includes('5801') && r.includes('+1');
  }, 'read-only recheck names the exact one-cent discrepancy', row(first[1]));
  const observed = (await text('body')).replace(/[,，\s]/g,'');
  for (const v of ['15864','15865']) assert.ok(observed.includes(v),observed);
  await shot('16-one-cent-after-restart');
  const directory = path.join(dir,'verified-download');
  fs.mkdirSync(directory);
  await ctx.chrome.cdp.call('Browser.setDownloadBehavior',{behavior:'allow',downloadPath:directory});
  await click(tid('receipt-download'));
  const name = await until(() => fs.readdirSync(directory).find(file => file.endsWith('.json')), 'verified receipt download');
  const serialized = fs.readFileSync(path.join(directory,name),'utf8');
  const artifact = JSON.parse(serialized);
  assert.equal(artifact.committed_snapshot.committed_total_cents,15864);
  assert.equal(artifact.current_verification.total_cents,15865);
  const changed = artifact.current_verification.rows.filter(item => item.delta_cents !== 0);
  assert.deepEqual(changed.map(r=>[r.tenant_id,r.order_id,r.expected_cents,r.actual_cents,r.delta_cents]),
    [['1','91002',5800,5801,1]]);
  ctx.writeArtifact('download-verified-receipt.json',serialized);
  await page.viewport(390,844,true);
  await page.call('Emulation.setEmulatedMedia',{features:[
    {name:'forced-colors',value:'active'},{name:'prefers-reduced-motion',value:'reduce'},
    {name:'prefers-reduced-transparency',value:'reduce'},
  ]});
  assert.deepEqual(await page.evaluate(() => [innerWidth,innerHeight,document.documentElement.scrollWidth]),[390,844,390]);
  const fallback = await page.evaluate(() => getComputedStyle(document.querySelector('.pay-bar')).backdropFilter);
  assert.equal(fallback,'none');
  await page.call('Emulation.setTouchEmulationEnabled',{enabled:true});
  const detail = row(first[1]) + ' button';
  await page.evaluate(sel => document.querySelector(sel).scrollIntoView({block:'center',inline:'nearest',behavior:'instant'}),detail);
  const tap = await page.point(detail);
  const textLines = await page.evaluate(sel => {
    const range = document.createRange();
    range.selectNodeContents(document.querySelector(sel));
    return new Set([...range.getClientRects()].filter(r => r.width).map(r => r.top)).size;
  },detail);
  assert.equal(textLines,1,'the 5-digit order key fits on one line at 390 CSS pixels');
  await shot('18-mobile-one-cent-forced-reduced');
  await page.call('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[tap]});
  await page.call('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
  await present('[role="dialog"]');
  await shot('19-mobile-payment-detail');
  await page.key('Escape');
  await page.call('Emulation.setTouchEmulationEnabled',{enabled:false});
  await page.viewport(983,868);
  await page.call('Emulation.setEmulatedMedia',{features:[]});
  verify('fresh worker reads the original receipt and current cents without rewriting payments','mismatch',mismatch);
  verify('second fixture and restart leave primary two confirmed batches untouched','both',target);
  note('server restart preserved original 15,864 and a live reconciliation identified 15,865 (+1 on 91002)',{previousURL:new URL(previousURL).hash});
}

module.exports = {readSaved, restartAndReconcile};
