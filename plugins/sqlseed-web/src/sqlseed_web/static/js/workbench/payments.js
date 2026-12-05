import {get, h, store} from '../api.js';
import {errorText, replaceContent, serverText, tr} from '../i18n.js';
import '../i18n/messages/payments.js';
import {button} from './ui.js';
import {createPaymentFlow} from './payment-flow.js';
import {openConnectionDialog} from './connection.js';

const lastPaymentRoute = new Map();

export function taskSwitcher(paymentTask) {
  const choices = [
    ['generic', tr('payments.generic'), '#/workbench', !paymentTask],
    ['payments', tr('payments.title'), '#/workbench?task=payments', paymentTask]
  ];
  return h('div', {class:'wb-task-switch', role:'group', 'aria-label':tr('payments.tasks')},
    ...choices.map(([name, label, hash, selected]) => button(label, () => {
      if (!selected) location.hash = name === 'payments' ? lastPaymentRoute.get(store.connId) || hash : hash;
    }, {small:true, 'data-testid':`task-${name}`, 'aria-pressed':String(selected)})));
}

function snapshotPaymentRun(record) {
  if (record.kind !== 'payment') throw new Error(String(tr('payments.wrongType')));
  const plan = record.payment_plan;
  return record.payment_receipt || {
    id:record.id, status:record.status, committed:record.status === 'error' ? false : null,
    count:plan.count, yaml:plan.yaml, receipt:plan.receipt, rule_id:plan.rule_id, rule_source:plan.rule_source,
    rows:[], committed_total_cents:null, total_cents:null, error:record.error
  };
}

export function mountPayments({root, taskBar, connId, currentMount, requestedHash, replaceRoute}) {
  const panel = h('section', {class:'wb-payment-entry', 'data-testid':'payment-capability', 'aria-live':'polite'});
  replaceContent(root, taskBar, panel);
  let disposed = false, flow = null;
  const current = () => !disposed && currentMount() && store.connId === connId;
  const connect = () => openConnectionDialog({workbenchRequest:location.hash});
  const rememberRoute = suffix => {
    if (!current()) return;
    replaceRoute(suffix);
    if (connId) lastPaymentRoute.set(connId, location.hash);
  };
  function show(status, ...children) {
    panel.setAttribute('data-status', status);
    replaceContent(panel, h('h1', {}, tr('payments.title')), ...children);
  }
  const choose = () => button(tr('payments.choose'), connect, {glyph:'database', 'data-testid':'payment-connect'});
  const entry = '#/workbench?task=payments';
  if (requestedHash === entry && connId && lastPaymentRoute.has(connId)) {
    const remembered = lastPaymentRoute.get(connId);
    if (remembered !== entry) {
      replaceRoute(remembered.slice(entry.length));
      requestedHash = remembered;
    }
  }
  const query = new URLSearchParams(requestedHash.split('?')[1]);
  const runId = query.get('run'), draftId = query.get('draft');
  async function load() {
    if (!connId && !runId) {
      show('disconnected', h('p', {}, tr('payments.disconnected')), choose());
      return;
    }
    show('checking', h('p', {}, tr('payments.checking')));
    try {
      const prefix = '/api/workbench/payments/' + encodeURIComponent(connId);
      if (runId) {
        const path = '/api/workbench/runs/' + encodeURIComponent(runId);
        const readRun = async () => snapshotPaymentRun(await get(path));
        const record = await get(path);
        if (!current()) return;
        const historyState = {orders:[], rules:[], compatible:false, target_key:record.target_key, database:record.target_label};
        flow = createPaymentFlow({panel,connId,state:historyState,current,replaceRoute:rememberRoute,connect,
          initialReceipt:snapshotPaymentRun(record), canReconcile:false, readRun});
        const inspectTarget = async () => {
          if (!connId || !current()) return;
          try {
            const state = await get(prefix + '/state');
            if (current() && state.target_key === record.target_key) {
              lastPaymentRoute.set(connId, requestedHash);
              flow.setTarget(state);
            }
          } catch (error) {
            if (current()) flow.setConnectionError(errorText(error), inspectTarget);
          }
        };
        await inspectTarget();
        return;
      }
      // A target-bound draft and a schema read share the connection lock.
      const state = await get(prefix + '/state');
      if (!current()) return;
      const editing = query.get('edit') === '1';
      const record = draftId ? await get(prefix + '/drafts/' + encodeURIComponent(draftId) + (editing ? '?include_orders=true' : '')) : null;
      if (!current()) return;
      if (record || state.compatible || state.rules?.some(rule => rule.collection_mode)) {
        lastPaymentRoute.set(connId, requestedHash);
        flow = createPaymentFlow({panel,connId,state,current,replaceRoute:rememberRoute,connect, draft:record,
          editing});
      } else {
        show('incompatible', h('h2', {}, tr('payments.incompatible')), h('p', {}, serverText(state, 'blocked')), choose());
      }
    } catch (error) {
      if (current()) show('error', h('h2', {}, tr('payments.failed')), h('p', {role:'alert'}, errorText(error)),
        button(tr('payments.retry'), load), choose(), ...(runId || draftId ? [button(tr('payments.newTask'), () => {
          lastPaymentRoute.delete(connId);
          location.hash = entry;
        })] : []));
    }
  }
  return {ready:load(), destroy() { disposed = true; flow?.destroy(); }};
}
