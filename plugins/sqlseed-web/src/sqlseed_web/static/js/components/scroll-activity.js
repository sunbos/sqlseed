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
  const el = targetElement || (target && target.nodeType === 9 ? target.documentElement : target);
  if (!target || !el || typeof target.addEventListener !== 'function') {
    return {
      isScrolling: () => false,
      clear() {},
      destroy() {}
    };
  }
  const motionQuery = typeof window !== 'undefined' && typeof window.matchMedia === 'function'
    ? window.matchMedia('(prefers-reduced-motion: reduce)')
    : null;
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
