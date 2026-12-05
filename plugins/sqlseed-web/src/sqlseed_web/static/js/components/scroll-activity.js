function resolveScrollElement(target, explicit) {
  if (explicit) {
    return explicit;
  }
  if (target?.nodeType === 9) {
    return target.documentElement;
  }
  return target?.document?.documentElement || target;
}

function reducedMotionMatchQuery() {
  return typeof window !== 'undefined' && typeof window.matchMedia === 'function'
    ? window.matchMedia('(prefers-reduced-motion: reduce)')
    : null;
}

/**
 * Coordinate multiple nested scroll containers (e.g. Page / Orders / JSON) so
 * only the most recently moved layer is emphasized (`data-scroll-active` and
 * per-element `data-scrolling`), restoring calm scrollbars after `idleMs`.
 */
export function createExclusiveScrollTracker(layers = [], {
  root = null,
  rootAttribute = 'data-scroll-active',
  itemAttribute = 'data-scrolling',
  idleMs = 700
} = {}) {
  const entries = (layers || []).filter(entry => entry && entry.name && typeof entry.target?.addEventListener === 'function')
    .map(entry => ({
      name: entry.name,
      target: entry.target,
      element: resolveScrollElement(entry.target, entry.element)
    }));
  const motionQuery = reducedMotionMatchQuery();
  let timer = null;
  let activeName = null;
  let activeElement = null;
  let destroyed = false;

  const isReduced = () => Boolean(motionQuery?.matches);

  function clear() {
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
    activeName = null;
    activeElement?.removeAttribute(itemAttribute);
    activeElement = null;
    root?.removeAttribute?.(rootAttribute);
    for (const entry of entries) {
      if (entry.element?.getAttribute?.(itemAttribute) !== null) {
        entry.element.removeAttribute(itemAttribute);
      }
    }
  }

  function activate(name, element = null) {
    if (destroyed || isReduced()) {
      clear();
      return;
    }
    activeName = name;
    if (activeElement !== element) {
      activeElement?.removeAttribute(itemAttribute);
      activeElement = element;
    }
    root?.setAttribute?.(rootAttribute, name);
    for (const entry of entries) {
      if (!entry.element) {
        continue;
      }
      if (entry.name === name) {
        if (entry.element.getAttribute(itemAttribute) !== 'true') {
          entry.element.setAttribute(itemAttribute, 'true');
        }
      } else if (entry.element.getAttribute(itemAttribute) !== null) {
        entry.element.removeAttribute(itemAttribute);
      }
    }
    if (activeElement && activeElement.getAttribute(itemAttribute) !== 'true') {
      activeElement.setAttribute(itemAttribute, 'true');
    }
    if (timer !== null) {
      clearTimeout(timer);
    }
    timer = setTimeout(() => {
      timer = null;
      if (!destroyed) {
        clear();
      }
    }, idleMs);
  }

  function onMotionChange() {
    if (isReduced()) {
      clear();
    }
  }

  const bound = entries.map(entry => {
    const handler = () => activate(entry.name);
    entry.target.addEventListener('scroll', handler, { passive: true });
    return [entry, handler];
  });
  motionQuery?.addEventListener?.('change', onMotionChange);

  return {
    getActive: () => activeName,
    activate,
    clear,
    destroy() {
      if (destroyed) {
        return;
      }
      destroyed = true;
      clear();
      for (const [entry, handler] of bound) {
        entry.target.removeEventListener('scroll', handler, { passive: true });
      }
      motionQuery?.removeEventListener?.('change', onMotionChange);
    }
  };
}

/**
 * Toggle `[data-overlap]` on a scroll viewport only while scrolled content sits
 * underneath a sticky bar, and sync `--wb-orders-bar-height` / width CSS vars.
 */
export function trackStickyOverlap({
  viewport,
  bar,
  firstContentSelector = 'tbody tr, .wb-orders-empty',
  boundarySelector = null,
  attribute = 'data-overlap',
  heightVar = '--wb-orders-bar-height',
  widthVar = '--wb-orders-viewport-width',
  extraObserve = []
} = {}) {
  if (!viewport || !bar) {
    return { update() {}, syncMetrics() {}, destroy() {} };
  }
  let destroyed = false;

  const update = () => {
    if (destroyed) {
      return false;
    }
    const first = viewport.querySelector(firstContentSelector);
    const boundary = boundarySelector ? viewport.querySelector(boundarySelector) : null;
    const edgeEl = boundary || bar;
    const overlap = Boolean(
      viewport.scrollTop > 0 &&
      first &&
      typeof first.getBoundingClientRect === 'function' &&
      typeof edgeEl?.getBoundingClientRect === 'function' &&
      first.getBoundingClientRect().top < edgeEl.getBoundingClientRect().bottom - 0.5
    );
    viewport.toggleAttribute?.(attribute, overlap);
    return overlap;
  };

  const syncMetrics = () => {
    if (destroyed) {
      return;
    }
    if (heightVar && bar.offsetHeight > 0) {
      viewport.style?.setProperty?.(heightVar, `${bar.offsetHeight}px`);
    }
    if (widthVar && viewport.clientWidth > 0) {
      viewport.style?.setProperty?.(widthVar, `${viewport.clientWidth}px`);
    }
    update();
  };

  viewport.addEventListener('scroll', update, { passive: true });
  let resizeObserver = null;
  if (typeof ResizeObserver !== 'undefined') {
    resizeObserver = new ResizeObserver(syncMetrics);
    resizeObserver.observe(viewport);
    resizeObserver.observe(bar);
    for (const node of extraObserve) {
      if (node) {
        resizeObserver.observe(node);
      }
    }
  }
  syncMetrics();

  return {
    update,
    syncMetrics,
    destroy() {
      if (destroyed) {
        return;
      }
      destroyed = true;
      viewport.removeEventListener('scroll', update, { passive: true });
      resizeObserver?.disconnect();
    }
  };
}

/**
 * Track active scrolling on a scrollable container via a lightweight
 * `data-scrolling="true"` attribute cleared after an idle delay, respecting
 * `prefers-reduced-motion: reduce` and cleaning up listeners/timers on destroy.
 */
export function trackScrollActivity(target, {
  idleMs = 650,
  attribute = 'data-scrolling',
  targetElement = null
} = {}) {
  const el = targetElement || (target?.nodeType === 9 ? target.documentElement : target);
  if (!target || !el || typeof target.addEventListener !== 'function') {
    return {
      isScrolling: () => false,
      clear() {},
      destroy() {}
    };
  }
  const motionQuery = reducedMotionMatchQuery();
  let timer = null;
  let destroyed = false;

  const reducedMotion = () => Boolean(motionQuery?.matches);

  function clear() {
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
    if (el.getAttribute(attribute) !== null) {
      el.removeAttribute(attribute);
    }
  }

  function onScroll() {
    if (destroyed || reducedMotion()) {
      clear();
      return;
    }
    if (el.getAttribute(attribute) !== 'true') {
      el.setAttribute(attribute, 'true');
    }
    if (timer !== null) {
      clearTimeout(timer);
    }
    timer = setTimeout(() => {
      timer = null;
      if (!destroyed) {
        clear();
      }
    }, idleMs);
  }

  function onMotionChange() {
    if (reducedMotion()) {
      clear();
    }
  }

  target.addEventListener('scroll', onScroll, { passive: true });
  motionQuery?.addEventListener?.('change', onMotionChange);

  return {
    isScrolling: () => el.getAttribute(attribute) === 'true',
    clear,
    destroy() {
      if (destroyed) {
        return;
      }
      destroyed = true;
      clear();
      target.removeEventListener('scroll', onScroll, { passive: true });
      motionQuery?.removeEventListener?.('change', onMotionChange);
    }
  };
}
