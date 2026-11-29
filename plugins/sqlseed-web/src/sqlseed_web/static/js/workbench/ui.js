import * as _actions from '../components/actions.js';
import * as _numberControl from '../components/number-control.js';
import * as _selectAll from '../components/select-all.js';
import * as _disclosureCard from '../components/disclosure-card.js';
import * as _scrollActivity from '../components/scroll-activity.js';
import { h } from '../api.js';

export function icon(name) {
  return _actions.icon(name);
}

export function button(label, action, options) {
  return _actions.button(label, action, options);
}

export function createActionGroup(items, options) {
  return _actions.createActionGroup(items, options);
}

export function pairedActions(secondary, primary, options) {
  return _actions.pairedActions(secondary, primary, options);
}

export function modal(title, options) {
  return _actions.modal(title, options);
}

export function guardNumberWheel(input, options) {
  return _numberControl.guardNumberWheel(input, options);
}

export function createNumberControl(options) {
  return _numberControl.createNumberControl(options);
}

export function createSelectAllController(options) {
  return _selectAll.createSelectAllController(options);
}

export function createDisclosureCard(options) {
  return _disclosureCard.createDisclosureCard(options);
}

export function trackScrollActivity(target, options) {
  return _scrollActivity.trackScrollActivity(target, options);
}

export function download(name, text, type = 'application/json') {
  const url = URL.createObjectURL(new Blob([text], {
    type
  }));
  const a = h('a', {
    href: url,
    download: name
  });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function valueText(value) {
  if (value === null) {
    return 'NULL';
  }
  if (value === undefined) {
    return '—';
  }
  return typeof value === 'object' ? JSON.stringify(value) : String(value);
}
