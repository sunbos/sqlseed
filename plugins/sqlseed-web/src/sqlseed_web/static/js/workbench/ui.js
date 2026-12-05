import * as _actions from '../components/actions.js';
import * as _numberControl from '../components/number-control.js';
import * as _selectAll from '../components/select-all.js';
import * as _disclosureCard from '../components/disclosure-card.js';
import * as _scrollActivity from '../components/scroll-activity.js';
import * as _glassDrawer from '../components/glass-drawer.js';
import * as _codeEditor from '../components/code-editor.js';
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

export function createExclusiveScrollTracker(layers, options) {
  return _scrollActivity.createExclusiveScrollTracker(layers, options);
}

export function trackPressState(options) {
  return _actions.trackPressState(options);
}

export function brandMark(className) {
  return _actions.brandMark(className);
}

export function trackStickyOverlap(options) {
  return _scrollActivity.trackStickyOverlap(options);
}

export function createGlassDrawer(options) {
  return _glassDrawer.createGlassDrawer(options);
}

export function createCodeEditor(options) {
  return _codeEditor.createCodeEditor(options);
}

export function renderHighlightedCode(preEl, code, language, options) {
  return _codeEditor.renderHighlightedCode(preEl, code, language, options);
}

export function createSearchControl(options) {
  return _actions.createSearchControl(options);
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
