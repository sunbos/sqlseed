import { h } from '../api.js';
import { button } from './actions.js';

/**
 * Prevent accidental value changes from mouse-wheel scrolling while a numeric
 * input is focused, without interfering with normal unfocused page scrolling.
 */
export function guardNumberWheel(input, { ownerDocument = null } = {}) {
  if (!input || typeof input.addEventListener !== 'function') {
    return () => {};
  }
  const onWheel = event => {
    const doc = ownerDocument || input.ownerDocument || document;
    if (doc.activeElement === input) {
      event.preventDefault();
    }
  };
  input.addEventListener('wheel', onWheel, { passive: false });
  return () => {
    input.removeEventListener('wheel', onWheel, { passive: false });
  };
}

/**
 * Create a shared `.wb-number-control` (`input[type=number]` + explicit `+`/`−`
 * stepper buttons) that preserves raw invalid drafts, protects focused wheel
 * events, supports keyboard arrow stepping, and tracks disabled state.
 */
export function createNumberControl({
  value = '',
  min = null,
  max = null,
  step = 1,
  integer = step !== 'any' && Number.isInteger(Number(step)),
  disabled = false,
  readOnly = false,
  placeholder = '',
  title = null,
  name = '',
  id = '',
  ariaLabel = '',
  ariaInvalid = null,
  ariaDescribedby = '',
  increaseLabel = '+',
  decreaseLabel = '−',
  class: extraClass = '',
  inputAttrs = {},
  onInput = null,
  onChange = null,
  onStep = null
} = {}) {
  const minBound = min !== null && min !== '' && Number.isFinite(Number(min)) ? Number(min) : null;
  const maxBound = max !== null && max !== '' && Number.isFinite(Number(max)) ? Number(max) : null;
  const stepValue = step === 'any' || !Number.isFinite(Number(step)) || Number(step) <= 0 ? 1 : Number(step);
  const precision = integer ? 0 : (String(stepValue).split('.')[1] || '').length;

  const attrs = {
    type: 'number',
    step: step === 'any' ? 'any' : stepValue,
    value: value ?? '',
    disabled: Boolean(disabled),
    ...inputAttrs
  };
  if (min !== null && min !== '') {
    attrs.min = min;
  }
  if (max !== null && max !== '') {
    attrs.max = max;
  }
  if (readOnly) {
    attrs.readonly = true;
  }
  if (placeholder) {
    attrs.placeholder = placeholder;
  }
  if (title !== null && title !== '') {
    attrs.title = title;
  }
  if (name) {
    attrs.name = name;
  }
  if (id) {
    attrs.id = id;
  }
  if (ariaLabel !== '' && ariaLabel != null) {
    attrs['aria-label'] = ariaLabel;
  }
  if (ariaInvalid !== null && ariaInvalid !== undefined) {
    attrs['aria-invalid'] = ariaInvalid;
  }
  if (ariaDescribedby) {
    attrs['aria-describedby'] = ariaDescribedby;
  }

  const input = h('input', attrs);
  const stopWheelGuard = guardNumberWheel(input);
  let destroyed = false;

  const parseNumeric = raw => {
    if (input.validity?.badInput) {
      return null;
    }
    const text = String(raw);
    if (integer) {
      const pattern = minBound !== null && minBound >= 0 ? /^\d+$/ : /^-?\d+$/;
      if (!pattern.test(text)) {
        return null;
      }
      const parsed = Number(text);
      if (!Number.isSafeInteger(parsed)) {
        return null;
      }
      if (minBound !== null && parsed < minBound) {
        return null;
      }
      if (maxBound !== null && parsed > maxBound) {
        return null;
      }
      return parsed;
    }
    if (!/^-?(?:\d+(?:\.\d+)?|\.\d+)$/.test(text.trim())) {
      return null;
    }
    const parsed = Number(text);
    if (!Number.isFinite(parsed)) {
      return null;
    }
    if (minBound !== null && parsed < minBound) {
      return null;
    }
    if (maxBound !== null && parsed > maxBound) {
      return null;
    }
    return parsed;
  };

  function stepBy(delta) {
    if (destroyed || input.disabled || readOnly) {
      return false;
    }
    const current = parseNumeric(input.value);
    if (current === null) {
      input.focus?.({ preventScroll: true });
      return false;
    }
    const rawNext = current + delta;
    if (integer && !Number.isSafeInteger(rawNext)) {
      input.focus?.({ preventScroll: true });
      return false;
    }
    if (!Number.isFinite(rawNext)) {
      input.focus?.({ preventScroll: true });
      return false;
    }
    let next = precision > 0 ? Number(rawNext.toFixed(precision)) : rawNext;
    if (minBound !== null) {
      next = Math.max(minBound, next);
    }
    if (maxBound !== null) {
      next = Math.min(maxBound, next);
    }
    if (next === current) {
      return false;
    }
    input.value = String(next);
    const event = { target: input, currentTarget: input };
    onInput?.(event, api);
    onStep?.(next, api);
    onChange?.(event, api);
    return true;
  }

  const handleInput = event => {
    if (!destroyed) {
      onInput?.(event, api);
    }
  };
  const handleChange = event => {
    if (!destroyed) {
      onChange?.(event, api);
    }
  };
  input.addEventListener('input', handleInput);
  input.addEventListener('change', handleChange);

  const increment = button('+', () => stepBy(stepValue), {
    plain: true,
    disabled: Boolean(disabled || readOnly),
    'aria-label': increaseLabel
  });
  const decrement = button('−', () => stepBy(-stepValue), {
    plain: true,
    disabled: Boolean(disabled || readOnly),
    'aria-label': decreaseLabel
  });
  const actions = h('span', { class: 'wb-number-actions' }, increment, decrement);
  const el = h('span', {
    class: `wb-number-control${extraClass ? ' ' + extraClass : ''}`
  }, input, actions);

  const api = {
    el,
    input,
    increment,
    decrement,
    stepBy,
    setDisabled(nextDisabled) {
      const flag = Boolean(nextDisabled);
      input.disabled = flag;
      increment.disabled = flag || readOnly;
      decrement.disabled = flag || readOnly;
    },
    setValue(nextValue) {
      input.value = nextValue == null ? '' : String(nextValue);
    },
    getValue() {
      return input.value;
    },
    destroy() {
      if (destroyed) {
        return;
      }
      destroyed = true;
      stopWheelGuard();
      input.removeEventListener('input', handleInput);
      input.removeEventListener('change', handleChange);
    }
  };
  return api;
}
