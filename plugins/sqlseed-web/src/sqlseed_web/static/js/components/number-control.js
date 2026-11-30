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

function toFiniteBound(bound) {
  if (bound == null || bound === '') {
    return null;
  }
  const num = Number(bound);
  return Number.isFinite(num) ? num : null;
}

function resolveStepValue(step) {
  const num = Number(step);
  return step === 'any' || !Number.isFinite(num) || num <= 0 ? 1 : num;
}

function buildNumberInputAttrs(opts) {
  const attrs = {
    type: 'number',
    step: opts.step === 'any' ? 'any' : opts.stepValue,
    value: opts.value ?? '',
    disabled: Boolean(opts.disabled),
    ...opts.inputAttrs
  };
  if (opts.readOnly) {
    attrs.readonly = true;
  }
  if (opts.ariaInvalid != null) {
    attrs['aria-invalid'] = opts.ariaInvalid;
  }
  const optionalFields = {
    min: opts.min,
    max: opts.max,
    placeholder: opts.placeholder,
    title: opts.title,
    name: opts.name,
    id: opts.id,
    'aria-label': opts.ariaLabel,
    'aria-describedby': opts.ariaDescribedby
  };
  for (const [key, val] of Object.entries(optionalFields)) {
    if (val != null && val !== '') {
      attrs[key] = val;
    }
  }
  return attrs;
}

function numericPattern(integer, minBound) {
  if (!integer) {
    return /^-?(?:\d+(?:\.\d+)?|\.\d+)$/;
  }
  return minBound !== null && minBound >= 0 ? /^\d+$/ : /^-?\d+$/;
}

function withinBounds(parsed, minBound, maxBound) {
  if (minBound !== null && parsed < minBound) {
    return false;
  }
  return maxBound === null || parsed <= maxBound;
}

function parseNumericDraft(input, raw, { integer, minBound, maxBound }) {
  if (input.validity?.badInput) {
    return null;
  }
  const text = String(raw);
  const candidate = integer ? text : text.trim();
  if (!numericPattern(integer, minBound).test(candidate)) {
    return null;
  }
  const parsed = Number(candidate);
  const valid = integer ? Number.isSafeInteger(parsed) : Number.isFinite(parsed);
  return valid && withinBounds(parsed, minBound, maxBound) ? parsed : null;
}

function resolveSteppedValue(current, delta, { integer, precision, minBound, maxBound }) {
  const rawNext = current + delta;
  const validNext = integer ? Number.isSafeInteger(rawNext) : Number.isFinite(rawNext);
  if (!validNext) {
    return null;
  }
  let next = precision > 0 ? Number(rawNext.toFixed(precision)) : rawNext;
  if (minBound !== null) {
    next = Math.max(minBound, next);
  }
  if (maxBound !== null) {
    next = Math.min(maxBound, next);
  }
  return next === current ? null : next;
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
  const minBound = toFiniteBound(min);
  const maxBound = toFiniteBound(max);
  const stepValue = resolveStepValue(step);
  const precision = integer ? 0 : (String(stepValue).split('.')[1] || '').length;

  const input = h('input', buildNumberInputAttrs({
    value, min, max, step, stepValue, disabled, readOnly, placeholder, title, name, id, ariaLabel, ariaInvalid, ariaDescribedby, inputAttrs
  }));
  const stopWheelGuard = guardNumberWheel(input);
  let destroyed = false;

  function stepBy(delta) {
    if (destroyed || input.disabled || readOnly) {
      return false;
    }
    const current = parseNumericDraft(input, input.value, { integer, minBound, maxBound });
    if (current === null) {
      input.focus?.({ preventScroll: true });
      return false;
    }
    const next = resolveSteppedValue(current, delta, { integer, precision, minBound, maxBound });
    if (next === null) {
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
