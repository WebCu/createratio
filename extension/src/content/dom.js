(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory;
  else root.PageQueries = factory;
})(globalThis, function (environment) {
  'use strict';
  const { document, location, Element, getComputedStyle } = environment;
  function matches(node, selectors = []) {
    return !!node && selectors.some(selector => node.matches(selector));
  }
  function closest(node, selectors = []) {
    if (typeof node?.closest !== 'function') return null;
    for (const selector of selectors) {
      const found = node.closest(selector);
      if (found) return found;
    }
    return null;
  }
  /** @param {Element} node */
  function styleOf(node) {
    const view = node.ownerDocument?.defaultView;
    return view ? view.getComputedStyle(node) : getComputedStyle(node);
  }
  function visible(node) {
    if (!node?.isConnected || !node.getClientRects().length) return false;
    const style = styleOf(node);
    return style.visibility !== 'hidden' && style.display !== 'none' && !node.closest('[hidden],[aria-hidden="true"]');
  }
  function focused() {
    let node = document.activeElement;
    for (;;) {
      const inner =
        node?.shadowRoot?.activeElement || /** @type {HTMLIFrameElement} */ (node)?.contentDocument?.activeElement;
      if (!inner) return node;
      if (!visible(node)) return null;
      node = inner;
    }
  }
  function onScreen(node) {
    if (!visible(node)) return false;
    let { top, left, bottom, right } = node.getBoundingClientRect();
    const set = value => !!value && value !== 'none';
    for (let doc = node.ownerDocument || document; ; ) {
      const viewport = doc.documentElement;
      top = Math.max(top, 0);
      left = Math.max(left, 0);
      const scrollport = (doc.compatMode === 'BackCompat' && doc.body) || viewport;
      bottom = Math.min(bottom, scrollport.clientHeight);
      right = Math.min(right, scrollport.clientWidth);
      let position = styleOf(node).position;
      for (
        let ancestor = node.assignedSlot || node.parentElement || node.parentNode?.host;
        ancestor && ancestor !== viewport;
        ancestor = ancestor.assignedSlot || ancestor.parentElement || ancestor.parentNode?.host
      ) {
        const style = styleOf(ancestor);
        if (style.display === 'contents') continue;
        if (ancestor === doc.body) {
          const root = styleOf(viewport);
          if (root.overflowX === 'visible' && root.overflowY === 'visible') continue;
        }
        const containsFixed =
          set(style.transform) ||
          set(style.filter) ||
          set(style.backdropFilter) ||
          set(style.perspective) ||
          set(style.translate) ||
          set(style.rotate) ||
          set(style.scale) ||
          /transform|translate|rotate|scale|filter|perspective/.test(style.willChange || '') ||
          /paint|layout|strict|content/.test(style.contain || '');
        if (
          position === 'fixed'
            ? !containsFixed
            : position === 'absolute' && !containsFixed && (style.position || 'static') === 'static'
        )
          continue;
        position = style.position;
        const box = ancestor.getBoundingClientRect();
        const paintClip = /paint|strict|content/.test(style.contain || '');
        if (paintClip || style.overflowY !== 'visible') {
          const scale = ancestor.offsetHeight ? (box.bottom - box.top) / ancestor.offsetHeight : 1;
          top = Math.max(top, box.top + ancestor.clientTop * scale);
          bottom = Math.min(bottom, box.top + (ancestor.clientTop + ancestor.clientHeight) * scale);
        }
        if (paintClip || style.overflowX !== 'visible') {
          const scale = ancestor.offsetWidth ? (box.right - box.left) / ancestor.offsetWidth : 1;
          left = Math.max(left, box.left + ancestor.clientLeft * scale);
          right = Math.min(right, box.left + (ancestor.clientLeft + ancestor.clientWidth) * scale);
        }
      }
      const frame = doc.defaultView?.frameElement;
      if (!frame) break;
      if (!visible(frame)) return false;
      const box = frame.getBoundingClientRect(),
        style = styleOf(frame);
      const scaleX = frame.offsetWidth ? (box.right - box.left) / frame.offsetWidth : 1,
        scaleY = frame.offsetHeight ? (box.bottom - box.top) / frame.offsetHeight : 1;
      const x = frame.clientLeft + (Number.parseFloat(style.paddingLeft) || 0),
        y = frame.clientTop + (Number.parseFloat(style.paddingTop) || 0);
      top = box.top + (y + top) * scaleY;
      bottom = box.top + (y + bottom) * scaleY;
      left = box.left + (x + left) * scaleX;
      right = box.left + (x + right) * scaleX;
      node = frame;
      doc = frame.ownerDocument || document;
    }
    return bottom > top && right > left;
  }
  function enabled(node) {
    return visible(node) && !node.disabled && node.getAttribute('aria-disabled') !== 'true';
  }
  function find(scope, selectors = []) {
    for (const selector of selectors)
      for (const node of scope.querySelectorAll(selector)) if (visible(node)) return node;
    return null;
  }
  function label(node) {
    return (node.getAttribute('aria-label') || node.textContent || '').trim().replace(/\s+/g, ' ');
  }
  function composerScope(node, editorSelectors, submitSelectors) {
    for (let scope = node.parentElement; scope && scope !== document.body; scope = scope.parentElement) {
      if (find(scope, editorSelectors) && find(scope, submitSelectors)) return scope;
    }
    return null;
  }
  function ownProfilePath(selectors) {
    for (const selector of selectors) {
      const link = document.querySelector(selector);
      if (link) {
        try {
          return new URL(link.href, location.href).pathname.replace(/\/+$/, '');
        } catch (_) {
          return null;
        }
      }
    }
    return null;
  }
  function lightAction(target, config) {
    for (const [action, selectors] of Object.entries(config.light)) {
      const button = closest(target, selectors);
      if (enabled(button)) return { button, action, submission: false };
    }
    if (config.menuItem) {
      const item = closest(target, config.menuItem);
      if (enabled(item))
        for (const [action, labels] of Object.entries(config.lightLabels)) {
          if (labels.some(text => text.toLowerCase() === label(item).toLowerCase()))
            return { button: item, action, submission: false };
        }
    }
    return null;
  }
  function submitKey(event) {
    return (
      event.key === 'Enter' &&
      !event.shiftKey &&
      !event.altKey &&
      !event.isComposing &&
      event.keyCode !== 229 &&
      !event.repeat &&
      !event.defaultPrevented
    );
  }
  return {
    matches,
    closest,
    visible,
    focused,
    onScreen,
    enabled,
    find,
    label,
    composerScope,
    ownProfilePath,
    lightAction,
    submitKey
  };
});
