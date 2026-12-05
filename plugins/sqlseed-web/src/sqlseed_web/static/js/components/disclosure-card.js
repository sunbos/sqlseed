import { h } from '../api.js';
import { isLocalized, replaceContent, setText, tr } from '../i18n.js';
import '../i18n/messages/components.js';
import { trackScrollActivity } from './scroll-activity.js';
import { renderHighlightedCode } from './code-editor.js';
import { button, icon } from './actions.js';

/**
 * Build a bordered `.wb-disclosure-card` containing a native `<summary>` and a
 * keyboard-focusable scrollable `<pre tabindex="0">` code/JSON region with line
 * numbers, syntax highlighting, and a copy action.
 */
export function createDisclosureCard({
  title,
  description = null,
  code = '',
  content = null,
  codeLabel = null,
  language = 'auto',
  copyLabel = tr('common.copy'),
  copiedLabel = tr('common.copied'),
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
  });

  const codeLangLabel = h('span', { class: 'wb-code-lang' });
  let copyTimer = null;
  let destroyed = false;

  const copyBtn = button(copyLabel, async () => {
    if (!globalThis.navigator?.clipboard?.writeText) return;
    try {
      await navigator.clipboard.writeText(pre.textContent ?? '');
    } catch {
      return;
    }
    if (destroyed) return;
    setText(copyBtn, copiedLabel);
    if (copyTimer !== null) clearTimeout(copyTimer);
    copyTimer = setTimeout(() => {
      if (!destroyed) {
        replaceContent(copyBtn, icon('copy'), copyLabel);
      }
      copyTimer = null;
    }, 1400);
  }, { small: true, glyph: 'copy', class: 'wb-action is-small wb-code-tool' });

  const codeHead = h('div', { class: 'wb-disclosure-code-head' }, codeLangLabel, copyBtn);

  function applyCode(text) {
    if (!text) {
      pre.replaceChildren();
      codeHead.hidden = true;
      return;
    }
    const resolved = renderHighlightedCode(pre, text, language);
    codeLangLabel.textContent = resolved.toUpperCase();
    codeHead.hidden = false;
  }
  applyCode(formattedCode);

  const summary = h('summary', summaryAttrs, title);
  const descriptionNode = description ? h('p', { class: 'muted' }, description) : null;
  const actionNodes = Array.isArray(actions) ? actions.filter(Boolean) : [actions].filter(Boolean);
  const body = h('div', {
    class: 'wb-disclosure-body',
    ...bodyAttrs
  }, descriptionNode, codeHead, pre, ...actionNodes);
  const el = h('details', {
    class: `wb-disclosure-card${extraClass ? ' ' + extraClass : ''}`,
    ...(open ? { open: true } : {})
  }, summary, body);

  const tracker = scrollActivity ? trackScrollActivity(pre) : null;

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
      const nextText = typeof nextCode === 'string' ? nextCode : JSON.stringify(nextCode, null, 2);
      applyCode(nextText);
    },
    destroy() {
      if (destroyed) {
        return;
      }
      destroyed = true;
      if (copyTimer !== null) {
        clearTimeout(copyTimer);
        copyTimer = null;
      }
      tracker?.destroy();
      if (typeof onToggle === 'function') {
        el.removeEventListener('toggle', handleToggle);
      }
    }
  };
}
