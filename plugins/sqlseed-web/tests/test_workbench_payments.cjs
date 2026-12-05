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
