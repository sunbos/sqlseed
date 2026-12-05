import { h } from '../api.js';
import { replaceContent, setText, tr } from '../i18n.js';
import '../i18n/messages/components.js';
import { button, icon } from './actions.js';

const YAML_KEYWORDS = new Set(['true', 'false', 'yes', 'no', 'on', 'off', 'null', '~']);
const JSON_KEYWORDS = new Set(['true', 'false', 'null']);
const MAX_HIGHLIGHT_LINES = 2000;
const MAX_HIGHLIGHT_LENGTH = 100_000;
let nextCodeEditorHelpId = 0;

/**
 * Infer `'json'` or `'yaml'` from an optional explicit hint and source text.
 */
export function detectCodeLanguage(code, language = 'auto') {
  if (language === 'yaml' || language === 'json' || language === 'plain') {
    return language;
  }
  const trimmed = String(code ?? '').trimStart();
  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    return 'json';
  }
  return 'yaml';
}

function pushToken(tokens, type, text) {
  if (!text) {
    return;
  }
  const prev = tokens.at(-1);
  if (prev && prev.type === type) {
    prev.text += text;
  } else {
    tokens.push({ type, text });
  }
}

function tokenizeInlineScalar(text, tokens, isJson) {
  const keywords = isJson ? JSON_KEYWORDS : YAML_KEYWORDS;
  let i = 0;
  while (i < text.length) {
    const ch = text[i];
    if (ch === ' ' || ch === '\t') {
      let end = i + 1;
      while (end < text.length && (text[end] === ' ' || text[end] === '\t')) end++;
      pushToken(tokens, 'plain', text.slice(i, end));
      i = end;
      continue;
    }
    if (!isJson && ch === '#') {
      const prev = i === 0 ? ' ' : text[i - 1];
      if (i === 0 || /\s/.test(prev)) {
        pushToken(tokens, 'comment', text.slice(i));
        break;
      }
    }
    if (ch === '"' || (!isJson && ch === '\'')) {
      const quote = ch;
      let end = i + 1;
      while (end < text.length) {
        if (text[end] === '\\' && quote === '"') {
          end += 2;
          continue;
        }
        if (text[end] === quote) {
          end++;
          break;
        }
        end++;
      }
      const raw = text.slice(i, end);
      const after = text.slice(end).trimStart();
      if (isJson && after.startsWith(':')) {
        pushToken(tokens, 'key', raw);
      } else {
        pushToken(tokens, 'string', raw);
      }
      i = end;
      continue;
    }
    if ('{}[],:'.includes(ch)) {
      pushToken(tokens, 'punct', ch);
      i++;
      continue;
    }
    let end = i + 1;
    while (end < text.length && !'{}[],: \t"\''.includes(text[end])) {
      if (!isJson && text[end] === '#' && /\s/.test(text[end - 1])) break;
      end++;
    }
    const word = text.slice(i, end);
    const lower = word.toLowerCase();
    if (keywords.has(lower)) {
      pushToken(tokens, 'bool', word);
    } else if (/^-?(?:\d+(?:\.\d+)?|\.\d+)(?:[eE][+-]?\d+)?$/.test(word)) {
      pushToken(tokens, 'number', word);
    } else {
      pushToken(tokens, isJson ? 'plain' : 'string', word);
    }
    i = end;
  }
}

function tokenizeYamlLine(line) {
  const tokens = [];
  const leadMatch = line.match(/^(\s*)(.*)$/);
  const indent = leadMatch ? leadMatch[1] : '';
  let rest = leadMatch ? leadMatch[2] : line;
  if (indent) {
    pushToken(tokens, 'plain', indent);
  }
  if (!rest) {
    return tokens;
  }
  if (rest.startsWith('#')) {
    pushToken(tokens, 'comment', rest);
    return tokens;
  }
  if (rest === '---' || rest === '...') {
    pushToken(tokens, 'punct', rest);
    return tokens;
  }
  const listMatch = rest.match(/^(-(?:\s+|$))(.*)$/);
  if (listMatch) {
    pushToken(tokens, 'punct', listMatch[1]);
    rest = listMatch[2];
    if (!rest) {
      return tokens;
    }
  }
  const keyMatch = rest.match(/^("(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|[^:#{[\s][^:#{[]*?)(:\s*|:$)(.*)$/);
  if (keyMatch) {
    pushToken(tokens, 'key', keyMatch[1]);
    pushToken(tokens, 'punct', keyMatch[2]);
    if (keyMatch[3]) {
      tokenizeInlineScalar(keyMatch[3], tokens, false);
    }
    return tokens;
  }
  tokenizeInlineScalar(rest, tokens, false);
  return tokens;
}

/**
 * Tokenize source lines for lightweight YAML / JSON syntax highlighting.
 */
export function tokenizeCode(code, language = 'auto') {
  const lang = detectCodeLanguage(code, language);
  const lines = String(code ?? '').replace(/\r\n?/g, '\n').split('\n');
  const isJson = lang === 'json';
  return {
    language: lang,
    lines: lines.map(line => {
      if (lang === 'plain') return [{type: 'text', text: line}];
      if (isJson) {
        const tokens = [];
        tokenizeInlineScalar(line, tokens, true);
        return tokens;
      }
      return tokenizeYamlLine(line);
    })
  };
}

/**
 * Render syntax-highlighted code lines into a `<pre>` element while keeping
 * `pre.textContent` equal to the raw source text (line numbers live in CSS).
 */
export function renderHighlightedCode(preEl, code, language = 'auto', {
  activeLine = -1
} = {}) {
  const raw = String(code ?? '').replace(/\r\n?/g, '\n');
  const resolvedLang = detectCodeLanguage(raw, language);
  preEl.classList.add('wb-code-block');
  preEl.setAttribute('data-language', resolvedLang);
  // Bound the number of decorative DOM nodes without truncating the source.
  const plain = raw.length > MAX_HIGHLIGHT_LENGTH ||
    raw.split('\n', MAX_HIGHLIGHT_LINES + 1).length > MAX_HIGHLIGHT_LINES;
  if (plain) {
    preEl.setAttribute('data-plain-code', '');
    preEl.textContent = raw;
    return resolvedLang;
  }
  preEl.removeAttribute('data-plain-code');
  const { lines } = tokenizeCode(raw, resolvedLang);
  const fragmentNodes = [];
  for (let i = 0; i < lines.length; i++) {
    const lineEl = h('span', {
      class: `wb-code-line${i === activeLine ? ' is-active' : ''}`
    });
    for (const token of lines[i]) {
      lineEl.append(token.type === 'plain' ? token.text : h('span', { class: `wb-tok-${token.type}` }, token.text));
    }
    fragmentNodes.push(lineEl);
    if (i < lines.length - 1) {
      fragmentNodes.push('\n');
    }
  }
  preEl.replaceChildren(...fragmentNodes);
  return resolvedLang;
}

function analyzeSyntax(text, language) {
  const value = String(text ?? '');
  const trimmed = value.trim();
  if (!trimmed) {
    return { language, ok: true, message: tr('codeEditor.empty') };
  }
  if (language === 'json') {
    try {
      JSON.parse(trimmed);
      return { language, ok: true, message: tr('codeEditor.validJson') };
    } catch {
      return { language, ok: false, message: tr('codeEditor.invalidJson') };
    }
  }
  if (value.includes('\t')) {
    return { language, ok: false, message: tr('codeEditor.yamlTabs') };
  }
  return { language, ok: true, message: tr('codeEditor.yamlIndent') };
}

function lineColAt(value, pos) {
  const slice = String(value ?? '').slice(0, Math.max(0, pos));
  const lines = slice.split('\n');
  return { line: lines.length, col: lines[lines.length - 1].length + 1 };
}

function normalizeYamlIndent(text) {
  return String(text ?? '').replace(/\r\n?/g, '\n').replace(/^(\t+)/gm, m => '  '.repeat(m.length));
}

function replaceIndentation(textarea, replacement, start, end, nextStart, nextEnd) {
  const owner = textarea.ownerDocument;
  const direction = textarea.selectionDirection;
  // A native editing command adds this change to the browser's undo history.
  if (owner?.activeElement === textarea && typeof owner.execCommand === 'function') {
    textarea.setSelectionRange(start, end);
    const command = replacement ? 'insertText' : 'delete';
    if (owner.execCommand(command, false, replacement)) {
      textarea.setSelectionRange(nextStart, nextEnd, direction);
      return;
    }
  }
  if (typeof textarea.setRangeText === 'function') {
    textarea.setRangeText(replacement, start, end, 'preserve');
  } else {
    const value = textarea.value;
    textarea.value = value.slice(0, start) + replacement + value.slice(end);
  }
  textarea.selectionStart = nextStart;
  textarea.selectionEnd = nextEnd;
  dispatchInputEvent(textarea);
}

function handleTabIndentation(textarea, shiftKey) {
  const value = String(textarea.value ?? '');
  const start = textarea.selectionStart ?? 0;
  const end = textarea.selectionEnd ?? start;

  if (start === end && !shiftKey) {
    replaceIndentation(textarea, '  ', start, end, start + 2, start + 2);
    return;
  }

  const lineStart = start === 0 ? 0 : value.lastIndexOf('\n', start - 1) + 1;
  const searchEnd = end > start && value[end - 1] === '\n' ? end - 1 : end;
  const lineEndIndex = value.indexOf('\n', searchEnd);
  const lineEnd = lineEndIndex === -1 ? value.length : lineEndIndex;
  const block = value.slice(lineStart, lineEnd);
  const lines = block.split('\n');

  let firstDelta = 0;
  let totalDelta = 0;
  const updatedLines = lines.map((line, idx) => {
    if (shiftKey) {
      const strip = line.startsWith('  ') ? 2 : line.startsWith(' ') || line.startsWith('\t') ? 1 : 0;
      if (idx === 0) firstDelta = -strip;
      totalDelta -= strip;
      return line.slice(strip);
    }
    if (idx === 0) firstDelta = 2;
    totalDelta += 2;
    return `  ${line}`;
  });
  const replacement = updatedLines.join('\n');
  if (replacement === block) return;
  const nextStart = Math.max(lineStart, start + firstDelta);
  const nextEnd = Math.max(nextStart, end + totalDelta);
  replaceIndentation(textarea, replacement, lineStart, lineEnd, nextStart, nextEnd);
}

function handleAutoEnter(textarea) {
  const value = String(textarea.value ?? '');
  const start = textarea.selectionStart ?? 0;
  const end = textarea.selectionEnd ?? start;
  const lineStart = value.lastIndexOf('\n', Math.max(0, start - 1)) + 1;
  const beforeCursor = value.slice(lineStart, start);
  const indentMatch = beforeCursor.match(/^(\s*)/);
  let nextIndent = indentMatch ? indentMatch[1] : '';
  const trimmedBefore = beforeCursor.trimEnd();
  if (/[:{[]$/.test(trimmedBefore) || /^-\s*$/.test(trimmedBefore)) {
    nextIndent += '  ';
  }
  const insertion = `\n${nextIndent}`;
  if (typeof textarea.setRangeText === 'function') {
    textarea.setRangeText(insertion, start, end, 'end');
  } else {
    textarea.value = `${value.slice(0, start)}${insertion}${value.slice(end)}`;
    textarea.selectionStart = textarea.selectionEnd = start + insertion.length;
  }
}

function dispatchInputEvent(textarea) {
  const event = typeof Event === 'function'
    ? new Event('input', { bubbles: true })
    : { type: 'input', bubbles: true };
  textarea.dispatchEvent(event);
}

/**
 * Create a lightweight zero-build syntax-highlighted code editor wrapping a real
 * `<textarea>` (preserving IME, native undo, accessibility, and test attributes).
 */
export function createCodeEditor({
  value = '',
  language = 'auto',
  rows = 14,
  ariaLabel = tr('codeEditor.label'),
  placeholder = '',
  disabled = false,
  spellcheck = false,
  indentOnTab = true,
  autoIndentOnEnter = true,
  class: extraClass = '',
  textareaClass = 'wb-code',
  textareaAttrs = {},
  copyLabel = tr('common.copy'),
  copiedLabel = tr('common.copied'),
  formatLabel = tr('codeEditor.format'),
  onInput = null
} = {}) {
  const textarea = h('textarea', {
    class: `wb-code-input${textareaClass ? ' ' + textareaClass : ''}`,
    rows,
    spellcheck,
    'aria-label': ariaLabel,
    ...(placeholder ? { placeholder } : {}),
    ...(disabled ? { disabled: true } : {}),
    ...textareaAttrs
  });
  textarea.value = String(value ?? '');
  if (typeof textarea.setSelectionRange === 'function') {
    try {
      textarea.setSelectionRange(0, 0);
    } catch { /* Initial selection range optional in mocks */ }
  } else {
    textarea.selectionStart = 0;
    textarea.selectionEnd = 0;
  }

  const gutter = h('div', { class: 'wb-code-gutter', 'aria-hidden': 'true' });
  const highlight = h('pre', { class: 'wb-code-highlight', 'aria-hidden': 'true' });
  const langBadge = h('span', { class: 'wb-code-lang' });
  const statusBadge = h('span', { class: 'wb-code-status' });
  const cursorBadge = h('span', { class: 'wb-code-cursor' });
  const tabHelp = indentOnTab ? h('p', {
    class: 'wb-code-tab-help',
    id: `wb-code-tab-help-${++nextCodeEditorHelpId}`,
    role: 'status'
  }, tr('codeEditor.tabIndentHelp')) : null;
  if (tabHelp) {
    const description = textarea.getAttribute('aria-describedby');
    textarea.setAttribute('aria-describedby', [description, tabHelp.id].filter(Boolean).join(' '));
    textarea.setAttribute('aria-keyshortcuts', 'Control+M');
  }

  let copyResetTimer = null;
  let destroyed = false;
  let tabMovesFocus = false;

  const formatBtn = button(formatLabel, () => {
    if (textarea.disabled) return;
    const raw = String(textarea.value ?? '');
    const lang = detectCodeLanguage(raw, language);
    let formatted = raw;
    if (lang === 'json') {
      try {
        formatted = JSON.stringify(JSON.parse(raw), null, 2);
      } catch {
        return;
      }
    } else {
      formatted = normalizeYamlIndent(raw);
    }
    if (formatted !== raw) {
      setValue(formatted);
      dispatchInputEvent(textarea);
    }
    textarea.focus();
  }, { small: true, glyph: 'code', class: 'wb-action is-small wb-code-tool' });

  const copyBtn = button(copyLabel, async () => {
    if (!globalThis.navigator?.clipboard?.writeText) return;
    try {
      await navigator.clipboard.writeText(String(textarea.value ?? ''));
    } catch {
      return;
    }
    if (destroyed) return;
    setText(copyBtn, copiedLabel);
    if (copyResetTimer !== null) clearTimeout(copyResetTimer);
    copyResetTimer = setTimeout(() => {
      if (!destroyed) {
        replaceContent(copyBtn, icon('copy'), copyLabel);
      }
      copyResetTimer = null;
    }, 1400);
  }, { small: true, glyph: 'copy', class: 'wb-action is-small wb-code-tool' });

  const toolbar = h('div', { class: 'wb-code-editor-bar' },
    h('div', { class: 'wb-code-editor-meta' }, langBadge, statusBadge, cursorBadge),
    h('div', { class: 'wb-code-editor-actions' }, formatBtn, copyBtn));

  const stage = h('div', { class: 'wb-code-editor-stage' },
    gutter,
    h('div', { class: 'wb-code-surface' }, highlight, textarea));

  const el = h('div', {
    class: `wb-code-editor${extraClass ? ' ' + extraClass : ''}`
  }, toolbar, tabHelp, stage);

  function syncScroll() {
    highlight.scrollTop = textarea.scrollTop || 0;
    highlight.scrollLeft = textarea.scrollLeft || 0;
    gutter.scrollTop = textarea.scrollTop || 0;
  }

  function sync() {
    if (destroyed) {
      return;
    }
    const raw = String(textarea.value ?? '');
    const cursorPos = typeof textarea.selectionStart === 'number' ? textarea.selectionStart : 0;
    const { line, col } = lineColAt(raw, cursorPos);
    const activeIndex = line - 1;
    const resolvedLang = renderHighlightedCode(highlight, raw, language, { activeLine: activeIndex });
    const plain = highlight.getAttribute('data-plain-code') !== null;
    gutter.hidden = plain;
    const gutterLines = [];
    if (!plain) {
      const lineCount = raw.replace(/\r\n?/g, '\n').split('\n').length;
      for (let i = 1; i <= lineCount; i++) {
        gutterLines.push(h('span', {
          class: `wb-code-gutter-num${i === line ? ' is-active' : ''}`
        }, String(i)));
      }
    }
    gutter.replaceChildren(...gutterLines);

    langBadge.textContent = resolvedLang.toUpperCase();
    setText(cursorBadge, tr('codeEditor.cursor', {line, column: col}));
    const syntax = analyzeSyntax(raw, resolvedLang);
    setText(statusBadge, syntax.message);
    statusBadge.classList.toggle('is-warning', !syntax.ok);
    el.classList.toggle('is-disabled', Boolean(textarea.disabled));
    formatBtn.disabled = Boolean(textarea.disabled);
    syncScroll();
  }

  function setValue(next) {
    textarea.value = String(next ?? '');
    sync();
  }

  function setDisabled(flag) {
    textarea.disabled = Boolean(flag);
    sync();
  }

  const protoDesc = typeof HTMLTextAreaElement !== 'undefined'
    ? Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')
    : null;
  if (protoDesc?.configurable !== false && protoDesc?.get && protoDesc?.set) {
    try {
      Object.defineProperty(textarea, 'value', {
        configurable: true,
        get() { return protoDesc.get.call(this); },
        set(next) {
          protoDesc.set.call(this, next);
          sync();
        }
      });
    } catch { /* Non-configurable mock element in unit harness */ }
  }

  const handleInput = event => {
    sync();
    onInput?.(textarea.value, event);
  };
  const handleKeydown = event => {
    if (textarea.disabled || event.isComposing) {
      return;
    }
    if (tabHelp && event.ctrlKey && !event.altKey && !event.metaKey && !event.shiftKey &&
        (event.code === 'KeyM' || event.key?.toLowerCase() === 'm')) {
      event.preventDefault();
      if (!event.repeat) {
        tabMovesFocus = !tabMovesFocus;
        setText(tabHelp, tr(tabMovesFocus ? 'codeEditor.tabFocusHelp' : 'codeEditor.tabIndentHelp'));
      }
    } else if (event.key === 'Tab' && indentOnTab && !tabMovesFocus && !event.ctrlKey && !event.altKey && !event.metaKey) {
      event.preventDefault();
      handleTabIndentation(textarea, event.shiftKey);
    } else if (event.key === 'Enter' && autoIndentOnEnter) {
      event.preventDefault();
      handleAutoEnter(textarea);
      sync();
      onInput?.(textarea.value, event);
      dispatchInputEvent(textarea);
    }
  };
  const handleCursor = () => sync();

  textarea.addEventListener('input', handleInput);
  textarea.addEventListener('scroll', syncScroll, { passive: true });
  textarea.addEventListener('keydown', handleKeydown);
  textarea.addEventListener('click', handleCursor);
  textarea.addEventListener('keyup', handleCursor);
  textarea.addEventListener('select', handleCursor);

  sync();

  return {
    el,
    textarea,
    toolbar,
    sync,
    setValue,
    getValue: () => String(textarea.value ?? ''),
    setDisabled,
    destroy() {
      if (destroyed) {
        return;
      }
      destroyed = true;
      if (copyResetTimer !== null) {
        clearTimeout(copyResetTimer);
        copyResetTimer = null;
      }
      textarea.removeEventListener('input', handleInput);
      textarea.removeEventListener('scroll', syncScroll, { passive: true });
      textarea.removeEventListener('keydown', handleKeydown);
      textarea.removeEventListener('click', handleCursor);
      textarea.removeEventListener('keyup', handleCursor);
      textarea.removeEventListener('select', handleCursor);
    }
  };
}
