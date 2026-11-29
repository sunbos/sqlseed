import { h } from '../api.js';
import { isLocalized } from '../i18n.js';
import { trackScrollActivity } from './scroll-activity.js';

/**
 * Build a bordered `.wb-disclosure-card` containing a native `<summary>` and a
 * keyboard-focusable scrollable `<pre tabindex="0">` code/JSON region.
 */
export function createDisclosureCard({
  title,
  description = null,
  code = '',
  content = null,
  codeLabel = null,
  open = false,
  class: extraClass = '',
  summaryAttrs = {},
  preAttrs = {},
  bodyAttrs = {},
  actions = [],
  scrollActivity = true,
  onToggle = null
} = {}) {
  const initialCode = content ?? code ?? '';
  const formattedCode = typeof initialCode === 'string' ? initialCode : JSON.stringify(initialCode, null, 2);
  const label = codeLabel ?? (typeof title === 'string' || isLocalized(title) ? title : null);
  const pre = h('pre', {
    tabindex: 0,
    ...(label ? { 'aria-label': label } : {}),
    ...preAttrs
  }, formattedCode);
  const summary = h('summary', summaryAttrs, title);
  const descriptionNode = description ? h('p', { class: 'muted' }, description) : null;
  const actionNodes = Array.isArray(actions) ? actions.filter(Boolean) : [actions].filter(Boolean);
  const body = h('div', {
    class: 'wb-disclosure-body',
    ...bodyAttrs
  }, descriptionNode, pre, ...actionNodes);
  const el = h('details', {
    class: `wb-disclosure-card${extraClass ? ' ' + extraClass : ''}`,
    ...(open ? { open: true } : {})
  }, summary, body);

  const tracker = scrollActivity ? trackScrollActivity(pre) : null;
  let destroyed = false;

  const handleToggle = event => {
    if (!destroyed) {
      onToggle?.(Boolean(el.open), event);
    }
  };
  if (typeof onToggle === 'function') {
    el.addEventListener('toggle', handleToggle);
  }

  return {
    el,
    summary,
    body,
    pre,
    setOpen(nextOpen) {
      el.open = Boolean(nextOpen);
    },
    setContent(nextCode) {
      pre.textContent = typeof nextCode === 'string' ? nextCode : JSON.stringify(nextCode, null, 2);
    },
    destroy() {
      if (destroyed) {
        return;
      }
      destroyed = true;
      tracker?.destroy();
      if (typeof onToggle === 'function') {
        el.removeEventListener('toggle', handleToggle);
      }
    }
  };
}
