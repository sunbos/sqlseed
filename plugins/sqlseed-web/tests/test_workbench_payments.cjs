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
