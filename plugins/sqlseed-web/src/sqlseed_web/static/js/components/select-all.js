import { setText } from '../i18n.js';

/**
 * Coordinate a tri-state header select-all checkbox (`none` | `some` | `all`),
 * transitioning `indeterminate` clicks to select all visible items and a second
 * click to clear them, synchronizing optional count/label nodes and cleaning up
 * all listeners on `destroy()`.
 */
export function createSelectAllController({
  checkbox,
  countEl = null,
  labelEl = null,
  getItems = null,
  isSelected = null,
  setSelected = null,
  getCheckboxes = null,
  container = null,
  rowSelector = null,
  formatCount = null,
  formatLabel = null,
  isDisabled = () => false,
  onChange = null
} = {}) {
  let destroyed = false;

  const resolveItems = () => {
    if (typeof getItems === 'function') {
      return getItems() || [];
    }
    if (typeof getCheckboxes === 'function') {
      return getCheckboxes() || [];
    }
    if (container && rowSelector) {
      return [...container.querySelectorAll(rowSelector)];
    }
    return [];
  };

  const resolveSelected = item => {
    if (typeof isSelected === 'function') {
      return Boolean(isSelected(item));
    }
    return Boolean(item?.checked);
  };

  const applySelection = (items, shouldSelect) => {
    if (typeof setSelected === 'function') {
      setSelected(items, shouldSelect);
      return;
    }
    for (const item of items) {
      if (item) {
        item.checked = shouldSelect;
      }
    }
  };

  function computeState() {
    const items = resolveItems();
    const totalCount = items.length;
    let selectedCount = 0;
    for (const item of items) {
      if (resolveSelected(item)) {
        selectedCount++;
      }
    }
    let state = 'some';
    if (totalCount === 0 || selectedCount === 0) {
      state = 'none';
    } else if (selectedCount === totalCount) {
      state = 'all';
    }
    return { items, totalCount, selectedCount, state };
  }

  function sync() {
    const { totalCount, selectedCount, state } = computeState();
    if (checkbox) {
      checkbox.checked = state === 'all';
      checkbox.indeterminate = state === 'some';
      checkbox.disabled = Boolean(isDisabled({ state, selectedCount, totalCount })) || totalCount === 0;
    }
    if (labelEl && typeof formatLabel === 'function') {
      setText(labelEl, formatLabel({ state, selectedCount, totalCount }));
    }
    if (countEl && typeof formatCount === 'function') {
      setText(countEl, formatCount({ state, selectedCount, totalCount }));
    }
    return { state, selectedCount, totalCount };
  }

  function applyAndSync(shouldSelect, action) {
    if (destroyed) {
      return computeState();
    }
    const items = resolveItems();
    applySelection(items, shouldSelect);
    const snapshot = sync();
    onChange?.({ ...snapshot, action });
    return snapshot;
  }

  function onMasterChange() {
    if (destroyed) {
      return;
    }
    const previous = computeState();
    // Clicking an indeterminate checkbox always selects all currently visible items.
    const shouldSelect = previous.state === 'some' ? true : Boolean(checkbox?.checked);
    applyAndSync(shouldSelect, shouldSelect ? 'select-all' : 'clear');
  }

  function onContainerChange(event) {
    if (destroyed || !rowSelector) {
      return;
    }
    const target = event.target;
    if (target && target !== checkbox && target.matches?.(rowSelector)) {
      const snapshot = sync();
      onChange?.({ ...snapshot, action: 'item', target });
    }
  }

  checkbox?.addEventListener('change', onMasterChange);
  if (container && rowSelector) {
    container.addEventListener('change', onContainerChange);
  }
  sync();

  return {
    el: checkbox,
    sync,
    getState() {
      const { state, selectedCount, totalCount } = computeState();
      return { state, selectedCount, totalCount };
    },
    setAll(shouldSelect = true) {
      return applyAndSync(Boolean(shouldSelect), shouldSelect ? 'select-all' : 'clear');
    },
    clear() {
      return applyAndSync(false, 'clear');
    },
    toggle() {
      const current = computeState();
      const shouldSelect = current.state !== 'all';
      return applyAndSync(shouldSelect, shouldSelect ? 'select-all' : 'clear');
    },
    destroy() {
      if (destroyed) {
        return;
      }
      destroyed = true;
      checkbox?.removeEventListener('change', onMasterChange);
      if (container && rowSelector) {
        container.removeEventListener('change', onContainerChange);
      }
    }
  };
}
