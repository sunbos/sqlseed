import {get, h, store} from '../api.js';
import {errorText, replaceContent, serverText, tr} from '../i18n.js';
import '../i18n/messages/payments.js';
import {button} from './ui.js';
import {openConnectionDialog} from './connection.js';

export function taskSwitcher(paymentTask) {
  const choices = [
    ['generic', tr('payments.generic'), '#/workbench', !paymentTask],
    ['payments', tr('payments.title'), '#/workbench?task=payments', paymentTask]
  ];
  return h('div', {class:'wb-task-switch', role:'group', 'aria-label':tr('payments.tasks')},
    ...choices.map(([name, label, hash, selected]) => button(label, () => {
      if (!selected) location.hash = hash;
    }, {small:true, 'data-testid':`task-${name}`, 'aria-pressed':String(selected)})));
}

export function mountPayments({root, taskBar, connId, currentMount, requestedHash}) {
  const panel = h('section', {class:'wb-payment-entry', 'data-testid':'payment-capability', 'aria-live':'polite'});
  replaceContent(root, taskBar, panel);
  let disposed = false;
  const current = () => !disposed && currentMount() && store.connId === connId;
  const connect = () => openConnectionDialog({workbenchRequest:requestedHash});
  function show(status, ...children) {
    panel.setAttribute('data-status', status);
    replaceContent(panel, h('h1', {}, tr('payments.title')), ...children);
  }
  const choose = () => button(tr('payments.choose'), connect, {glyph:'database', 'data-testid':'payment-connect'});
  async function load() {
    if (!connId) {
      show('disconnected', h('p', {}, tr('payments.disconnected')), choose());
      return;
    }
    show('checking', h('p', {}, tr('payments.checking')));
    try {
      const state = await get(`/api/workbench/payments/${encodeURIComponent(connId)}/state`);
      if (!current()) return;
      if (state.compatible) {
        show('compatible', h('p', {}, tr('payments.compatible', {database:state.database})));
      } else {
        show('incompatible', h('h2', {}, tr('payments.incompatible')), h('p', {}, serverText(state, 'blocked')), choose());
      }
    } catch (error) {
      if (current()) show('error', h('h2', {}, tr('payments.failed')), h('p', {role:'alert'}, errorText(error)),
        button(tr('payments.retry'), load), choose());
    }
  }
  return {ready:load(), destroy() { disposed = true; }};
}
