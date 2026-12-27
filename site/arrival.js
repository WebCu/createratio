(() => {
  'use strict';

  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  const compactViewport = window.matchMedia('(max-height: 38rem), (max-width: 20rem)');
  const mask = 'radial-gradient(circle, transparent, black)';
  const supportsMask = CSS.supports('mask-image', mask) || CSS.supports('-webkit-mask-image', mask);

  function initialize() {
    const arrival = document.querySelector('.arrival');
    const stage = document.querySelector('.arrival-stage');
    const space = document.querySelector('#your-space');
    const scrollHint = document.querySelector('.scroll-hint');
    if (!arrival || !stage || !space) {
      document.documentElement.classList.remove('has-arrival');
      return;
    }

    const clamp = value => Math.max(0, Math.min(1, value));
    let enabled = false;
    let start = 0;
    let distance = 1;
    let stageWidth = 0;
    let stageHeight = 0;
    let radius = 0;
    let frame = 0;
    let lastProgress = -1;
    let automaticFrame = 0;
    let pointerInteraction = false;

    function stopAutomaticScroll() {
      cancelAnimationFrame(automaticFrame);
      automaticFrame = 0;
    }

    function handlePointerInput() {
      pointerInteraction = true;
      stopAutomaticScroll();
    }

    function handleKeyInput() {
      pointerInteraction = false;
      stopAutomaticScroll();
    }

    function apertureClip(aperture) {
      if (aperture <= 0 || stageWidth <= 0 || stageHeight <= 0) return 'none';
      const cx = stageWidth / 2;
      const cy = stageHeight / 2;
      return `path(evenodd, "M0 0 H${stageWidth} V${stageHeight} H0 Z M${cx - aperture} ${cy} A${aperture} ${aperture} 0 1 0 ${cx + aperture} ${cy} A${aperture} ${aperture} 0 1 0 ${cx - aperture} ${cy} Z")`;
    }

    function scrollThroughOpening(event) {
      if (
        !enabled ||
        event.defaultPrevented ||
        event.button !== 0 ||
        event.metaKey ||
        event.ctrlKey ||
        event.shiftKey ||
        event.altKey
      )
        return;
      event.preventDefault();
      stopAutomaticScroll();
      const from = window.scrollY;
      const to = start + distance;
      if (from >= to) return;
      const started = performance.now();
      function step(now) {
        const progress = clamp((now - started) / 2800);
        const eased = progress * progress * (3 - 2 * progress);
        window.scrollTo({ top: from + (to - from) * eased, behavior: 'instant' });
        schedule();
        automaticFrame = progress < 1 ? requestAnimationFrame(step) : 0;
        if (progress === 1) document.getElementById('main')?.focus({ preventScroll: true });
      }
      automaticFrame = requestAnimationFrame(step);
    }

    function render() {
      frame = 0;
      if (!enabled) return;
      const progress = clamp((window.scrollY - start) / distance);
      if (progress === lastProgress) return;
      lastProgress = progress;
      const eased = progress * progress * (3 - 2 * progress);
      const aperture = radius * eased;
      const style = arrival.style;
      style.setProperty('--aperture', `${aperture}px`);
      style.setProperty('--aperture-clip', apertureClip(aperture));
      style.setProperty('--thought-opacity', 1 - clamp(progress / 0.45));
      style.setProperty('--thought-shift', `${progress * 180}px`);
      style.setProperty('--noise-opacity', 1 - clamp(progress / 0.7));
      style.setProperty('--noise-travel', `${eased * 240}px`);
      style.setProperty('--orbit-scale', 1 + eased * 0.8);
      arrival.classList.toggle('is-open', progress >= 0.995);
    }

    function schedule() {
      if (enabled && !frame) frame = requestAnimationFrame(render);
    }

    function measure() {
      start = arrival.getBoundingClientRect().top + window.scrollY;
      stageWidth = stage.clientWidth || window.innerWidth;
      stageHeight = stage.offsetHeight;
      distance = Math.max(1, arrival.offsetHeight - stageHeight);
      radius = Math.hypot(stageWidth, stageHeight) * 0.55;
      lastProgress = -1;
      schedule();
    }

    function configure() {
      stopAutomaticScroll();
      enabled =
        !reducedMotion.matches &&
        supportsMask &&
        window.getComputedStyle(arrival).getPropertyValue('--arrival-layout').trim() !== 'compact';
      document.documentElement.classList.toggle('has-arrival', enabled);
      if (enabled) {
        measure();
      } else {
        cancelAnimationFrame(frame);
        frame = 0;
        arrival.classList.remove('is-open');
      }
    }

    window.addEventListener('scroll', schedule, { passive: true });
    if (scrollHint) scrollHint.addEventListener('click', scrollThroughOpening);
    window.addEventListener('wheel', stopAutomaticScroll, { passive: true });
    window.addEventListener('touchstart', handlePointerInput, { passive: true });
    window.addEventListener('pointerdown', handlePointerInput, { passive: true });
    window.addEventListener('keydown', handleKeyInput, { passive: true });
    window.addEventListener('resize', configure);
    reducedMotion.addEventListener('change', configure);
    document.addEventListener('focusin', event => {
      stopAutomaticScroll();
      if (enabled && !pointerInteraction && space.contains(event.target) && window.scrollY < start + distance) {
        window.scrollTo({ top: start + distance, behavior: 'instant' });
        schedule();
      }
    });

    configure();
    const target = document.getElementById(window.location.hash.slice(1));
    if (target) requestAnimationFrame(() => target.scrollIntoView({ block: 'start', behavior: 'instant' }));
  }

  function safeInitialize() {
    try {
      initialize();
    } catch {
      document.documentElement.classList.remove('has-arrival');
    }
  }

  if (document.readyState === 'loading') {
    document.documentElement.classList.toggle(
      'has-arrival',
      !reducedMotion.matches && supportsMask && !compactViewport.matches
    );
    const onReady = () => {
      if (document.readyState === 'loading') return;
      document.removeEventListener('readystatechange', onReady);
      document.removeEventListener('DOMContentLoaded', onReady);
      safeInitialize();
    };
    document.addEventListener('readystatechange', onReady);
    document.addEventListener('DOMContentLoaded', onReady);
  } else {
    safeInitialize();
  }
})();
