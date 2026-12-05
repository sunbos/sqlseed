import { h } from '../api.js';
import { createActionGroup, icon } from './actions.js';
import { setAttr, setText } from '../i18n.js';

/**
 * Create a non-modal, pointer/keyboard-resizable frosted glass side drawer
 * (`.wb-glass-drawer`) with optional sliding segmented tabs and scroll bounds.
 */
export function createGlassDrawer({
  id = 'field-drawer',
  headingId = `${id}-title`,
  title = '字段规则',
  closeLabel = '关闭抽屉',
  closeTitle = '关闭（Esc）',
  gripLabel = '调整抽屉宽度',
  gripTitle = '拖动调整宽度，也可以使用左右方向键',
  footerHint = '拖动左缘可调整宽度',
  footerShortcutKey = 'Esc',
  footerShortcutLabel = '关闭',
  dismiss = 'header',
  scrollLabel = null,
  widthLabel = width => `${width} 像素`,
  tabs = [],
  tabsLabel = '详情视图',
  initialTab = null,
  rootElement = null,
  defaultOpener = null,
  onOpenChange = null,
  onTabChange = null
} = {}) {
  let drawerOpen = false;
  let drawerOpener = null;
  let drawerWidthPreference = null;
  let resizePointer = null;
  let activeTab = initialTab || tabs[0]?.id || null;
  let destroyed = false;

  const gripEl = h('button', {
    type: 'button',
    class: 'edge-grip',
    'data-resize-drawer': '',
    role: 'separator',
    'aria-label': gripLabel,
    'aria-orientation': 'vertical',
    'aria-valuemin': '0',
    'aria-valuemax': '100',
    'aria-valuenow': '50',
    title: gripTitle
  }, h('span', {}));

  const headerTitleEl = h('span', {}, title);
  const closeBtn = dismiss === 'header' ? h('button', {
    type: 'button',
    class: 'wb-icon-button',
    'data-close-drawer': '',
    'aria-label': closeLabel,
    title: closeTitle
  }, icon('close')) : null;

  const header = h('header', { class: 'inspector-top' }, headerTitleEl, closeBtn);
  const pathEl = h('div', { class: 'inspector-path' });
  const titleEl = h('h2', { id: headingId, tabindex: -1 });
  const typeEl = h('p', { class: 'field-type' });

  const tabButtons = new Map();
  const tabPanels = new Map();
  let tablistEl = null;

  if (tabs.length > 0) {
    tablistEl = h('div', {
      class: 'field-tabs',
      role: 'tablist',
      'aria-label': tabsLabel,
      'data-active': activeTab
    });
    tabs.forEach((tab, index) => {
      const selected = tab.id === activeTab;
      const tabBtnId = tab.buttonId || `${id}-tab-${tab.id}`;
      const panelId = tab.panelId || `${id}-panel-${tab.id}`;
      const btn = h('button', {
        type: 'button',
        id: tabBtnId,
        class: 'wb-state-layer',
        role: 'tab',
        'data-tab': tab.id,
        'aria-controls': panelId,
        'aria-selected': String(selected),
        tabindex: selected ? '0' : '-1',
        onclick: () => selectTab(tab.id)
      }, tab.label);
      const panel = h('section', {
        id: panelId,
        class: 'field-panel',
        role: 'tabpanel',
        'aria-labelledby': tabBtnId,
        tabindex: '0',
        ...(selected ? {} : { hidden: true })
      }, ...(Array.isArray(tab.content) ? tab.content : [tab.content].filter(Boolean)));
      tabButtons.set(tab.id, { btn, tab, index });
      tabPanels.set(tab.id, panel);
      tablistEl.append(btn);
    });
  }

  const bodyEl = h('div', { class: 'inspector-body' },
    pathEl,
    titleEl,
    typeEl,
    tablistEl,
    ...tabPanels.values());

  const scrollEl = h('div', {
    class: 'inspector-scroll',
    role: 'region',
    'aria-label': scrollLabel ?? `${title}内容`
  }, bodyEl);

  const actions = dismiss === 'footer' ? createActionGroup([], {
    equal: true, class: 'inspector-footer wb-modal-actions'
  }) : null;
  const footer = actions || h('div', { class: 'inspector-footer' },
    h('span', {}, footerHint),
    h('span', {}, h('kbd', {}, footerShortcutKey), footerShortcutLabel));

  const el = h('aside', {
    id,
    class: 'wb-glass-drawer',
    tabindex: '-1',
    role: 'dialog',
    'aria-labelledby': headingId,
    'aria-modal': 'false',
    'data-open': 'false',
    inert: true
  }, gripEl, header, scrollEl, footer);

  function canvasWidth() {
    return rootElement?.clientWidth || el.parentElement?.clientWidth || (typeof window !== 'undefined' ? window.innerWidth : 1280) || 1280;
  }

  function widthRange() {
    const canvas = canvasWidth();
    const min = Math.min(290, Math.max(205, canvas * 0.52), Math.max(205, canvas - 32));
    const max = Math.max(min, Math.min(canvas - 35, canvas * (canvas < 700 ? 0.91 : 0.66), 870));
    return { min, max };
  }

  function size(proposed = null) {
    const canvas = canvasWidth();
    const { min, max } = widthRange();
    const ideal = proposed ?? drawerWidthPreference ?? Math.min(484, canvas * (canvas < 700 ? 0.83 : 0.4));
    const width = Math.max(min, Math.min(ideal, max));
    el.style.setProperty('--panel-width', `${width}px`);
    gripEl.setAttribute('aria-valuenow', String(Math.round((100 * (width - min)) / Math.max(1, max - min))));
    setAttr(gripEl, 'aria-valuetext', widthLabel(Math.round(width)));
    return width;
  }

  function updateScrollBoundary() {
    const overflows = scrollEl.scrollHeight > scrollEl.clientHeight + 1;
    scrollEl.toggleAttribute('data-scrollable', overflows);
    scrollEl.tabIndex = overflows ? 0 : -1;
    return overflows;
  }

  function stopDrag() {
    if (!resizePointer) {
      return false;
    }
    const pointerId = resizePointer.id;
    resizePointer = null;
    el.removeAttribute('data-resizing');
    if (gripEl.hasPointerCapture?.(pointerId)) {
      gripEl.releasePointerCapture(pointerId);
    }
    return true;
  }

  function selectTab(nextId) {
    if (!tabButtons.has(nextId)) {
      return;
    }
    activeTab = nextId;
    for (const [tabId, { btn }] of tabButtons.entries()) {
      const selected = tabId === activeTab;
      btn.setAttribute('aria-selected', String(selected));
      btn.tabIndex = selected ? 0 : -1;
      const panel = tabPanels.get(tabId);
      if (panel) {
        panel.hidden = !selected;
      }
    }
    if (tablistEl) {
      tablistEl.dataset.active = activeTab;
    }
    updateScrollBoundary();
    onTabChange?.(activeTab);
  }

  function setOpen(nextOpen, { opener = null, restoreFocus = true, focusOnOpen = true } = {}) {
    if (destroyed) {
      return;
    }
    if (nextOpen && opener) {
      drawerOpener = opener;
    }
    stopDrag();
    if (!nextOpen && restoreFocus && typeof document !== 'undefined' && el.contains(document.activeElement)) {
      const fallback = typeof defaultOpener === 'function' ? defaultOpener() : defaultOpener;
      const target = drawerOpener?.isConnected ? drawerOpener : fallback;
      if (target && !target.disabled) target.focus?.({ preventScroll: true });
    }
    drawerOpen = Boolean(nextOpen);
    el.inert = !drawerOpen;
    el.dataset.open = String(drawerOpen);
    onOpenChange?.(drawerOpen);
    if (drawerOpen && focusOnOpen) {
      (closeBtn || titleEl).focus({ preventScroll: true });
    }
  }

  const onCloseClick = () => setOpen(false, { restoreFocus: true });
  closeBtn?.addEventListener('click', onCloseClick);

  const onTabKeydown = event => {
    if (!tablistEl || tabs.length < 2) {
      return;
    }
    const list = [...tabButtons.values()].map(entry => entry.btn);
    const index = list.indexOf(event.target);
    if (index === -1) {
      return;
    }
    const nextIdx = {
      ArrowLeft: (index - 1 + list.length) % list.length,
      ArrowRight: (index + 1) % list.length,
      Home: 0,
      End: list.length - 1
    }[event.key];
    if (nextIdx === undefined) {
      return;
    }
    event.preventDefault();
    const targetBtn = list[nextIdx];
    selectTab(targetBtn.dataset.tab);
    targetBtn.focus();
  };
  tablistEl?.addEventListener('keydown', onTabKeydown);

  const onGripPointerDown = event => {
    if (event.button !== 0 || !event.isPrimary) {
      return;
    }
    resizePointer = {
      id: event.pointerId,
      x: event.clientX,
      width: el.getBoundingClientRect().width
    };
    el.dataset.resizing = 'true';
    gripEl.setPointerCapture?.(event.pointerId);
  };
  const onGripPointerMove = event => {
    if (resizePointer?.id === event.pointerId) {
      drawerWidthPreference = size(resizePointer.width + resizePointer.x - event.clientX);
    }
  };
  const onGripKeydown = event => {
    const width = el.getBoundingClientRect().width;
    const { min, max } = widthRange();
    const nextWidth = { ArrowLeft: width + 24, ArrowRight: width - 24, Home: min, End: max }[event.key];
    if (nextWidth !== undefined) {
      event.preventDefault();
      drawerWidthPreference = size(nextWidth);
    }
  };
  gripEl.addEventListener('pointerdown', onGripPointerDown);
  gripEl.addEventListener('pointermove', onGripPointerMove);
  gripEl.addEventListener('keydown', onGripKeydown);
  for (const name of ['pointerup', 'pointercancel', 'lostpointercapture']) {
    gripEl.addEventListener(name, stopDrag);
  }

  let resizeObserver = null;
  if (typeof ResizeObserver !== 'undefined') {
    resizeObserver = new ResizeObserver(() => {
      size();
      updateScrollBoundary();
    });
    resizeObserver.observe(bodyEl);
    resizeObserver.observe(scrollEl);
    if (rootElement) {
      resizeObserver.observe(rootElement);
    }
  }

  size();

  return {
    el,
    header,
    actions,
    scrollEl,
    bodyEl,
    pathEl,
    titleEl,
    typeEl,
    gripEl,
    closeBtn,
    tablistEl,
    getPanel: tabId => tabPanels.get(tabId) || null,
    isOpen: () => drawerOpen,
    isResizing: () => Boolean(resizePointer),
    stopDrag,
    open(opener = null, options = {}) {
      setOpen(true, { opener, ...options });
    },
    close(options = {}) {
      setOpen(false, options);
    },
    toggle(opener = null, options = {}) {
      setOpen(!drawerOpen, { opener, ...options });
    },
    selectTab,
    getActiveTab: () => activeTab,
    size,
    updateScrollBoundary,
    setTitle(value) { setText(titleEl, value); },
    setPath(value) { setText(pathEl, value); },
    setType(value) { setText(typeEl, value); },
    destroy() {
      if (destroyed) {
        return;
      }
      destroyed = true;
      stopDrag();
      resizeObserver?.disconnect();
      closeBtn?.removeEventListener('click', onCloseClick);
      tablistEl?.removeEventListener('keydown', onTabKeydown);
      gripEl.removeEventListener('pointerdown', onGripPointerDown);
      gripEl.removeEventListener('pointermove', onGripPointerMove);
      gripEl.removeEventListener('keydown', onGripKeydown);
      for (const name of ['pointerup', 'pointercancel', 'lostpointercapture']) {
        gripEl.removeEventListener(name, stopDrag);
      }
    }
  };
}
