const assert = require('node:assert/strict');
const test = require('node:test');
const {harness, deferred, schema} = require('./workbench_harness.cjs');

const task = (view, name) => view.root().querySelector(`[data-testid="task-${name}"]`);
const capability = view => view.root().querySelector('[data-testid="payment-capability"]');
const paymentHash = '#/workbench?task=payments';
const stateURL = name => `/api/workbench/payments/${name}/state`;
const compatible = {compatible:true, blocked:null, database:'orders.db', target_key:'A', orders:[], rules:[]};

test('payments are opt-in and return to the same general draft', async () => {
  const view = harness();
  await view.mount();
  const original = view.modelState();
  assert.equal(view.requests.some(item => item.url.includes('/payments/')), false);
  await task(view, 'payments').click();
  assert.equal(view.location.hash, paymentHash);
  view.leave();
  view.routes.set(stateURL('A'), () => compatible);
  await view.mount();
  assert.equal(capability(view).getAttribute('data-status'), 'compatible');
  await task(view, 'generic').click();
  assert.equal(view.location.hash, '#/workbench');
  view.leave();
  await view.mount();
  assert.equal(view.modelState(), original);
});

test('payments show the connection requirement without querying an absent target', async () => {
  const view = harness({connected:false});
  view.location.hash = paymentHash;
  await view.mount();
  assert.equal(capability(view).getAttribute('data-status'), 'disconnected');
  assert.ok(view.root().querySelector('[data-testid="payment-connect"]'));
  assert.equal(view.requests.length, 0);
});

test('payments preserve the new target and its incompatibility reason when the old response arrives', async () => {
  const view = harness(), old = deferred();
  view.location.hash = paymentHash;
  view.routes.set(stateURL('A'), () => old.promise);
  const first = view.mount();
  const firstRoot = view.root();
  view.leave();
  view.store.connId = 'B';
  view.routes.set(stateURL('B'), () => ({compatible:false, blocked:'Missing column orders.tenant_id'}));
  await view.mount();
  old.resolve(compatible); await first;
  assert.equal(firstRoot.isConnected, false);
  assert.equal(capability(view).getAttribute('data-status'), 'incompatible');
  assert.match(capability(view).textContent, /orders.tenant_id/);
});

test('a table remains browsable when its generator mapping is unavailable', async () => {
  const view = harness(), data = schema();
  data.tables[0].mapping_error = 'Generator mapping unavailable (ConfigurationError).';
  view.routes.set('/api/workbench/connections/A/schema', () => data);
  await view.mount();
  assert.match(view.root().querySelector('[data-generation-limitation]').textContent, /users/);
  assert.ok(view.root().querySelectorAll('.wb-field-name').some(node => node.textContent === 'amount'));
});

test('review and confirmation keep exact composite keys outside the safe integer range', async () => {
  const view = harness();
  const keys = [['9007199254740993','9007199254740995']];
  const order = {tenant_id:keys[0][0], order_id:keys[0][1], amount_cents:1250, eligible:true};
  const plan = {id:'plan', count:1, table:'payments', orders:[order], total_cents:1250, yaml:'tables: []'};
  view.routes.set(stateURL('A'), () => ({...compatible,orders:[order]}));
  const payloads = [];
  view.routes.set('/api/workbench/payments/A/plan', options => {payloads.push(JSON.parse(options.body)); return plan;});
  view.routes.set('/api/workbench/payments/A/apply', options => {
    payloads.push(JSON.parse(options.body));
    return {id:'run', status:'done', committed:true, count:1, committed_total_cents:1250, total_cents:1250, audit_ok:true,
      rows:[{...order,expected_cents:1250,actual_cents:1250,delta_cents:0,matched:true}],yaml:plan.yaml};
  });
  view.location.hash = paymentHash;
  await view.mount();
  const byId = name => view.document.querySelector(`[data-testid="${name}"]`);
  const selected = byId('select-' + keys[0].join('-'));
  selected.checked = true; await selected.dispatchEvent('change');
  await byId('main-action').click();
  assert.deepEqual(payloads, [{keys, receipt:'detail'}]);
  assert.equal(byId('page-step').getAttribute('data-step'), 'review');
  await byId('main-action').click();
  assert.equal(payloads.length, 1);
  await byId('confirm-apply').click();
  assert.deepEqual(payloads[1], {id:'plan'});
  assert.equal(byId('page-step').getAttribute('data-step'), 'audit');
  assert.match(byId('result-row-' + keys[0].join('-')).textContent, /1,250/);
});

test('switching connections while a plan is pending cannot show it on the other target', async () => {
  const view = harness(), pending = deferred();
  const order = {tenant_id:'1',order_id:'345',amount_cents:100,eligible:true};
  view.location.hash = paymentHash;
  view.routes.set(stateURL('A'), () => ({...compatible,orders:[order]}));
  view.routes.set(stateURL('B'), () => ({...compatible,target_key:'B',database:'other.db'}));
  view.routes.set('/api/workbench/payments/A/plan', () => pending.promise);
  view.routes.set('/api/workbench/payments/A/cancel', () => ({ok:true}));
  await view.mount();
  const checkbox = view.root().querySelector('[data-testid="select-1-345"]');
  checkbox.checked = true; await checkbox.dispatchEvent('change');
  const loading = view.root().querySelector('[data-testid="main-action"]').click();
  view.leave(); view.store.connId = 'B'; await view.mount();
  pending.resolve({id:'wrong-target',orders:[order],count:1,total_cents:100}); await loading;
  assert.equal(view.root().querySelector('[data-testid="page-step"]').getAttribute('data-step'), 'select');
  assert.equal(view.root().querySelector('[data-testid="main-action"]').disabled, true);
  assert.equal(view.document.querySelector('[data-testid="confirm-dialog"]'), null);
  const cancel = view.requests.find(req => req.url === '/api/workbench/payments/A/cancel');
  assert.deepEqual(JSON.parse(cancel.options.body), {id:'wrong-target'});
});

test('offline history opens the submitted snapshot with the live verification control disabled', async () => {
  const view = harness({connected:false});
  view.location.hash = paymentHash + '&run=old';
  view.routes.set('/api/workbench/runs/old', () => ({id:'old',kind:'payment',target_label:'old.db',
    target_key:'saved-target',payment_plan:{},payment_receipt:{id:'old', status:'done', count:3, rows:[],
      committed:true, committed_total_cents:15864, total_cents:15864, receipt:'detail', rule_id:'ORD-v1'}}));
  await view.mount();
  assert.equal(view.root().querySelector('[data-testid="page-step"]').getAttribute('data-step'), 'audit');
  assert.equal(view.root().querySelector('[data-testid="reconcile"]').disabled, true);
  assert.match(view.root().textContent, /15,864/);
  assert.equal(view.requests.length, 1);
});

test('interrupted runs keep commit unknown after a successful read-only reconciliation', async () => {
  const view = harness();
  view.location.hash = paymentHash + '&run=ambiguous';
  view.routes.set(stateURL('A'), () => compatible);
  view.routes.set('/api/workbench/runs/ambiguous', () => ({id:'ambiguous',kind:'payment',status:'interrupted',target_key:'A',
    target_label:'orders.db',payment_plan:{count:3,receipt:'detail',rule_id:'ORD-v1',yaml:'tables: []'}}));
  view.routes.set('/api/workbench/payments/A/runs/ambiguous/verify', () => ({id:'ambiguous',status:'interrupted',
    count:3,committed:null,committed_total_cents:null,total_cents:15865,verified_at:1000,rows:[],audit_ok:false}));
  await view.mount();
  await view.root().querySelector('[data-testid="reconcile"]').click();
  const totals = view.root().querySelector('.pay-totals');
  assert.match(totals.children[0].textContent, /—/);
  assert.match(totals.children[1].textContent, /15,865/);
  assert.match(view.root().querySelector('.pay-stats').textContent, /提交结果待核实/);
  assert.ok(!view.requests.some(req => req.options.method === 'POST'));
});

test('opening a saved payment configuration reads its old keys and reuse creates a distinct empty draft', async () => {
  const view = harness(), root = '/api/workbench/payments/A';
  view.location.hash = paymentHash + '&draft=archived';
  view.routes.set(stateURL('A'), () => ({...compatible,orders:[{tenant_id:'1',order_id:'77',eligible:false,amount_cents:110}]}));
  view.routes.set(root + '/drafts/archived', () => ({id:'archived',draft_id:'archived',revision:4,name:'January',rule_id:'ORD-v1',
    count:1,reviewed_keys:[['1','77']],keys:[],receipt:'tenant_summary',yaml:'tables: []'}));
  view.routes.set(root + '/reuse', options => {
    assert.deepEqual(JSON.parse(options.body), {draft_id:'archived',revision:4});
    return {draft_id:'fresh',revision:1,keys:[],receipt:'tenant_summary'};
  });
  await view.mount();
  assert.match(view.root().querySelector('.pay-table').textContent, /77/);
  assert.match(view.root().querySelector('.pay-meta').textContent, /按租户汇总/);
  assert.ok(!view.requests.some(req => req.options.method === 'POST'));
  await view.root().querySelector('[data-testid="reuse"]').click();
  assert.equal(view.location.hash, paymentHash + '&draft=fresh&edit=1');
  assert.equal(view.root().querySelector('[data-testid="select-1-77"]').checked, false);
  assert.equal(view.root().querySelector('[data-testid="main-action"]').disabled, true);
});

test('a saved payment configuration waits for the active connection read before checking its draft', async () => {
  const view = harness(), read = deferred();
  view.location.hash = paymentHash + '&draft=archived';
  view.routes.set(stateURL('A'), () => read.promise);
  const path = '/api/workbench/payments/A/drafts/archived';
  view.routes.set(path, () => ({draft_id:'archived',revision:2,receipt:'detail',count:0,reviewed_keys:[]}));
  const mounting = view.mount();
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(view.requests.map(req => req.url), [stateURL('A')]);
  read.resolve(compatible); await mounting;
  assert.deepEqual(view.requests.map(req => req.url), [stateURL('A'), path]);
  assert.ok(view.root().querySelector('[data-testid="reuse"]'));
});

test('read-only run history stays visible when its registered connection is busy', async () => {
  const view = harness(), probe = deferred();
  view.location.hash = paymentHash + '&run=finished';
  view.routes.set(stateURL('A'), () => probe.promise);
  view.routes.set('/api/workbench/runs/finished', () => ({kind:'payment', id:'finished', target_key:'A',target_label:'saved.db',
    payment_plan:{},payment_receipt:{id:'finished',status:'done',committed:true,count:1,total_cents:1299,committed_total_cents:1299,rows:[]}}));
  const mounting = view.mount();
  await new Promise(resolve => setImmediate(resolve));
  assert.match(view.root().textContent,/1,299/);
  assert.equal(view.root().querySelector('[data-testid="reconcile"]').disabled,true);
  probe.resolve(new Response(JSON.stringify({detail:'busy'}), {status:409})); await mounting;
  assert.equal(view.root().querySelector('[data-testid="page-step"]').getAttribute('data-step'),'audit');
  assert.equal(view.root().querySelector('[data-testid="reconcile"]').disabled,true);
  assert.match(view.root().textContent,/1,299/);
});

test('queued historical payments poll the workspace through completion without any live connection', async () => {
  const view = harness({connected:false}), finished = deferred();
  const path = '/api/workbench/runs/queued';
  view.location.hash = paymentHash + '&run=queued';
  let reads = 0;
  view.routes.set(path, () => {
    const record = {kind:'payment',id:'queued',target_key:'A',target_label:'saved.db',
      status:'queued',payment_plan:{count:1,receipt:'detail',rule_id:'ORD-v1'}};
    if (++reads > 1) {
      record.payment_receipt = {id:'queued',status:'done',committed:true,count:1,committed_total_cents:1299,total_cents:1299,rows:[]};
      finished.resolve();
    }
    return record;
  });
  await view.mount();
  await finished.promise; await new Promise(resolve => setImmediate(resolve));
  assert.match(view.root().textContent,/1,299/);
  assert.equal(view.root().querySelector('[data-testid="reconcile"]').disabled,true);
  assert.deepEqual(view.requests.map(req => req.url),[path,path]);
});

test('cold editing restores eligible full keys beyond the first page and identifies ineligible saved orders', async () => {
  const view = harness();
  const keys = [['1','9007199254740993'],['2','9007199254740993'],['1','77']];
  const rows = keys.map(([tenant_id,order_id],i) => ({tenant_id,order_id,amount_cents:1300 + i, eligible:i < 2,
    reason:i === 2 ? 'already paid' : ''}));
  view.location.hash = paymentHash + '&draft=edit&edit=1';
  view.routes.set(stateURL('A'), () => ({...compatible,orders:[rows[0]],has_more:true}));
  view.routes.set('/api/workbench/payments/A/drafts/edit?include_orders=true', () => ({draft_id:'edit',revision:5,
    keys:[], reviewed_keys:keys, reviewed_orders:rows, receipt:'tenant_summary', count:3}));
  await view.mount();
  for (const [index, pair] of keys.entries()) {
    const input = view.root().querySelector('[data-testid="select-' + pair.join('-') + '"]');
    assert.equal(input.checked,index < 2); assert.equal(input.disabled,index === 2);
  }
  assert.match(view.root().querySelector('[data-testid="unavailable-orders"]').textContent,/77.*already paid/);
  assert.equal(view.root().querySelector('[data-testid="receipt-format"]').value,'tenant_summary');
  assert.equal(view.root().querySelector('[data-testid="page-step"]').getAttribute('data-step'),'select');
  assert.ok(!view.requests.some(req=>req.options.method === 'POST'));
});

test('returning to payments from another page restores the current connection’s editing scope', async () => {
  const view = harness(), order = {tenant_id:'1',order_id:'88',amount_cents:100,eligible:true};
  const hash = paymentHash + '&draft=working&edit=1';
  view.location.hash = hash;
  view.routes.set(stateURL('A'), () => ({...compatible,orders:[order]}));
  view.routes.set('/api/workbench/payments/A/drafts/working?include_orders=true', () =>
    ({draft_id:'working', revision:2,receipt:'detail',keys:[],reviewed_keys:[]}));
  await view.mount();
  const input = view.root().querySelector('[data-testid="select-1-88"]');
  input.checked = true; await input.dispatchEvent('change');
  view.leave(); view.location.hash = '#/workbench'; await view.mount();
  await task(view,'payments').click();
  assert.equal(view.location.hash, hash);
  view.leave(); await view.mount();
  assert.equal(view.root().querySelector('[data-testid="select-1-88"]').checked,true);
});
