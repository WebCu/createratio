(() => {
  'use strict';
  const extensionAPI = globalThis.browser || globalThis.chrome;
  const messages = RuntimeMessages.create(extensionAPI.runtime);
  const integration = Sites.forURL(location.href);
  if (!integration) return;
  const site = integration.id;
  const scrollFriction = ScrollFriction.create({ document, Element, getComputedStyle });
  let scrollFrictionEnabled = false,
    scrollSpeed = 1;
  const INPUT_ACTIVE_DURATION = TrackerCore.asMilliseconds(30000);
  const session = crypto.randomUUID();
  let sequence = 0,
    lastSample = TrackerCore.asPageTime(performance.now()),
    /** @type {PageTime | null} */
    lastInput = null;
  let pageOrigin = TrackerCore.pageOriginFromClocks(TrackerCore.asEpochTime(Date.now()), lastSample);
  let enabled = false,
    mode = 'neutral';
  let wasVisible = document.visibilityState === 'visible',
    wasFocused = document.hasFocus();
  /** @type {IngestMessage[]} */
  let outbox = [];
  /** @type {TimeSegment[]} */
  let segments = [];
  /** @type {SiteActionEntry[]} */
  let actions = [];
  let delivery = null,
    stopped = false,
    pageActive = true,
    updating = false;
  const listeners = [];
  function listen(target, type, fn, options) {
    target.addEventListener(type, fn, options);
    listeners.push([target, type, fn, options]);
  }
  let adapter = null,
    failed = false;
  let refreshTimer = null,
    generation = null,
    recordingPaused = false,
    activeBeforeUpdate = false;
  let syncPending = true,
    syncRetryAt = TrackerCore.asPageTime(0),
    syncRetryDelay = 5000;
  const { maxPackets: MAX_PACKETS, maxItems: MAX_ITEMS, maxSeconds: MAX_SECONDS } = TrackerCore.DELIVERY_LIMITS;
  const clicks = new WeakMap();
  const INPUT_EVENTS = ['pointerdown', 'pointermove', 'keydown', 'wheel', 'touchstart', 'input'];
  /** @type {Document[]} */
  let frameDocuments = [];
  const OBSERVER_OPTIONS = {
    subtree: true,
    childList: true,
    attributes: true,
    attributeFilter: ['contenteditable', 'aria-hidden', 'style', 'class', 'data-testid']
  };
  let observedRoot = null;
  const observer = new MutationObserver(() => {
    if (!observedRoot || !pageActive || document.visibilityState !== 'visible') return;
    scheduleRefresh();
  });

  function clearRefreshTimer() {
    if (refreshTimer !== null) {
      clearTimeout(refreshTimer);
      refreshTimer = null;
    }
  }
  function syncObserver() {
    const root =
      !stopped && !updating && enabled && !recordingPaused && pageActive && document.visibilityState === 'visible'
        ? document.documentElement
        : null;
    if (root === observedRoot) return;
    if (observedRoot) {
      observer.disconnect();
      clearRefreshTimer();
    }
    observedRoot = root;
    if (root) observer.observe(root, OBSERVER_OPTIONS);
  }

  function resetInput() {
    lastInput = null;
    lastSample = TrackerCore.asPageTime(performance.now());
  }
  function queuePacket() {
    if (!segments.length && !actions.length) return;
    outbox.push({ type: 'ingest', id: `${session}:${sequence++}`, generation, site, segments, actions });
    segments = [];
    actions = [];
    if (outbox.length === MAX_PACKETS) {
      recordingPaused = true;
      mode = 'neutral';
      resetInput();
      syncObserver();
    }
  }

  /** @param {EpochTime} start
   * @param {EpochTime} end
   * @param {SegmentMode} segmentMode */
  function appendTime(start, end, segmentMode) {
    let cursor = start;
    const parts = TrackerCore.splitInterval(start, end);
    for (const [index, part] of parts.entries()) {
      if (segments.reduce((sum, segment) => sum + segment.sec, 0) + part.sec > MAX_SECONDS) queuePacket();
      if (recordingPaused) break;
      const tail = segments.at(-1);
      const partEnd =
        index === parts.length - 1 ? end : TrackerCore.timeAfter(cursor, TrackerCore.millisecondsFromSeconds(part.sec));
      if (tail && tail.mode === segmentMode && tail.date === part.date && tail.end === cursor) {
        tail.end = partEnd;
        tail.sec = TrackerCore.secondsFromMilliseconds(TrackerCore.millisecondsBetween(tail.start, tail.end));
      } else
        segments.push({
          ...part,
          sec: TrackerCore.secondsFromMilliseconds(TrackerCore.millisecondsBetween(cursor, partEnd)),
          mode: segmentMode,
          start: cursor,
          end: partEnd
        });
      cursor = partEnd;
      if (segments.length === MAX_ITEMS) queuePacket();
      if (recordingPaused) break;
    }
  }
  function settle() {
    const now = TrackerCore.asPageTime(performance.now());
    const epochNow = TrackerCore.asEpochTime(Date.now());
    const ms = recordingPaused
      ? 0
      : TrackerCore.activeMilliseconds({
          start: lastSample,
          end: now,
          lastInput,
          visible: pageActive && wasVisible,
          focused: wasFocused,
          mode
        });
    if (ms > 0 && (mode === 'create' || mode === 'consume')) {
      const activeStart = TrackerCore.asPageTime(Math.max(lastSample, lastInput));
      const activeEnd = TrackerCore.asPageTime(Math.min(now, TrackerCore.timeAfter(lastInput, INPUT_ACTIVE_DURATION)));
      appendTime(
        TrackerCore.epochTimeFromPageTime(activeStart, pageOrigin),
        TrackerCore.epochTimeFromPageTime(activeEnd, pageOrigin),
        mode
      );
    }
    lastSample = now;
    if (Math.abs(TrackerCore.millisecondsBetween(TrackerCore.epochTimeFromPageTime(now, pageOrigin), epochNow)) > 2)
      pageOrigin = TrackerCore.pageOriginFromClocks(epochNow, now);
  }
  /** @param {Document} frame
   * @param {'addEventListener' | 'removeEventListener'} method */
  function frameListeners(frame, method) {
    for (const type of INPUT_EVENTS) frame[method](type, markInput, { capture: true, passive: true });
    frame[method]('focusin', refresh, true);
    frame[method]('focusout', scheduleRefresh, true);
    frame[method]('scroll', scheduleRefresh, { capture: true, passive: true });
  }
  /** @param {Document[]} next */
  function watchFrames(next) {
    for (const frame of frameDocuments) if (!next.includes(frame)) frameListeners(frame, 'removeEventListener');
    for (const frame of next) if (!frameDocuments.includes(frame)) frameListeners(frame, 'addEventListener');
    frameDocuments = next;
  }
  function focusedFrames() {
    const frames = [];
    for (let node = document.activeElement; node; ) {
      const frame = /** @type {HTMLIFrameElement} */ (node).contentDocument;
      if (frame) frames.push(frame);
      node = node.shadowRoot?.activeElement || frame?.activeElement;
    }
    return frames;
  }
  function refresh() {
    if (stopped) return;
    watchFrames(enabled ? focusedFrames() : []);
    settle();
    try {
      mode = enabled && !recordingPaused ? adapter.mode() : 'neutral';
      if (!['create', 'consume', 'neutral'].includes(mode)) throw new Error('Invalid page classification');
    } catch (error) {
      pauseIntegration(error);
      return;
    }
    wasVisible = document.visibilityState === 'visible';
    wasFocused = document.hasFocus();
    scrollFriction.setSpeed(
      scrollFrictionEnabled && mode === 'consume' && pageActive && wasVisible && wasFocused ? scrollSpeed : 1
    );
    syncObserver();
  }
  function scheduleRefresh() {
    if (refreshTimer === null)
      refreshTimer = setTimeout(() => {
        refreshTimer = null;
        refresh();
      }, 150);
  }
  function canRecord(event) {
    return (
      event.isTrusted &&
      !stopped &&
      !updating &&
      enabled &&
      !recordingPaused &&
      pageActive &&
      document.hasFocus() &&
      document.visibilityState === 'visible'
    );
  }
  function markInput(event) {
    if (!canRecord(event)) return;
    settle();
    lastInput = lastSample;
    wasVisible = document.visibilityState === 'visible';
    wasFocused = document.hasFocus();
  }
  function pauseIntegration(error) {
    failed = true;
    enabled = false;
    watchFrames([]);
    adapter = null;
    mode = 'neutral';
    scrollFriction.setSpeed(1);
    segments = [];
    actions = [];
    outbox = [];
    lastInput = null;
    lastSample = TrackerCore.asPageTime(performance.now());
    syncObserver();
    console.warn(`CreateRatio: ${integration.name} integration paused until page reload.`, error.message);
  }
  function synchronizeTracking(nextEnabled, nextGeneration, preserveOutbox) {
    if (enabled === nextEnabled && generation === nextGeneration) return;
    if (preserveOutbox && enabled && !nextEnabled) {
      settle();
      queuePacket();
    }
    generation = nextGeneration;
    segments = [];
    actions = [];
    if (!preserveOutbox) outbox = [];
    recordingPaused = false;
    resetInput();
    enabled = nextEnabled;
    adapter = null;
    if (!enabled) return;
    try {
      const dom = PageQueries({ document, location, Element, getComputedStyle });
      adapter = integration.create({ document, location, dom });
      if (typeof adapter?.mode !== 'function' || typeof adapter?.action !== 'function')
        throw new Error('Invalid site adapter');
    } catch (error) {
      pauseIntegration(error);
    }
  }
  function acceptSnapshot(result) {
    const access = result.access[site];
    if (integration.access && !access) throw new Error('No response');
    const nextEnabled =
      !failed &&
      TrackerCore.trackingEnabled(site, result.settings) &&
      (!access || (access.enabled !== false && (access.goalAllowed || access.remainingMs > 0)));
    scrollFrictionEnabled = result.settings.scrollFrictionEnabled === true;
    scrollSpeed =
      (100 - (result.settings.scrollFrictionStrength ?? TrackerCore.DEFAULT_SCROLL_FRICTION_STRENGTH)) / 100;
    const nextGeneration = result.generation ?? null;
    synchronizeTracking(
      nextEnabled,
      nextGeneration,
      generation === nextGeneration && TrackerCore.trackingEnabled(site, result.settings)
    );
    syncPending = false;
    syncRetryAt = TrackerCore.asPageTime(0);
    syncRetryDelay = 5000;
    refresh();
  }
  function pump() {
    if (stopped) return Promise.resolve();
    if (!delivery)
      delivery = deliver().finally(() => {
        delivery = null;
      });
    return delivery;
  }
  async function deliver() {
    try {
      if (!outbox.length) {
        acceptSnapshot(await messages.send({ type: 'snapshot' }, 'No response'));
      }
      while (outbox.length && !stopped) {
        const packet = outbox[0];
        let result;
        try {
          result = await messages.send(packet, 'No response');
        } catch (error) {
          if (error.retryable !== false) throw error;
          if (outbox[0] === packet) outbox.shift();
          console.warn('CreateRatio: packet rejected.', error.message);
          continue;
        }
        acceptSnapshot(result);
        if (outbox[0] === packet) outbox.shift();
      }
      if (recordingPaused && !outbox.length) {
        recordingPaused = false;
        resetInput();
        refresh();
      }
    } catch (error) {
      if (!extensionAPI.runtime?.id || /context invalidated/i.test(error.message)) {
        stop();
      } else {
        syncPending = true;
        syncRetryAt = TrackerCore.timeAfter(
          TrackerCore.asPageTime(performance.now()),
          TrackerCore.asMilliseconds(syncRetryDelay)
        );
        syncRetryDelay = Math.min(syncRetryDelay * 2, 60000);
        console.warn('CreateRatio: tracking will retry.', error.message);
      }
    }
  }
  function flush() {
    if (stopped) return;
    settle();
    queuePacket();
    if (!syncPending || TrackerCore.asPageTime(performance.now()) >= syncRetryAt) void pump();
  }
  function counted(button) {
    const now = TrackerCore.asPageTime(performance.now());
    if (now - (clicks.get(button) ?? -Infinity) < 1000) return false;
    clicks.set(button, now);
    return true;
  }
  function recordAction(result) {
    if (!result) return;
    if (
      !integration.actions.includes(result.action) ||
      typeof result.submission !== 'boolean' ||
      !(result.button instanceof Element)
    )
      throw new Error('Invalid action recognition');
    if (!counted(result.button)) return;
    actions.push({ date: TrackerCore.localDate(), action: result.action, at: TrackerCore.asEpochTime(Date.now()) });
    flush();
  }
  function onInteraction(event) {
    if (!canRecord(event)) return;
    try {
      recordAction(adapter.action(event));
    } catch (error) {
      pauseIntegration(error);
      return;
    }
    scheduleRefresh();
  }
  function boundary() {
    refresh();
    flush();
  }
  for (const type of INPUT_EVENTS) listen(document, type, markInput, { capture: true, passive: true });
  listen(document, 'click', onInteraction, true);
  listen(document, 'keydown', onInteraction, true);
  listen(document, 'focusin', refresh, true);
  listen(document, 'focusout', scheduleRefresh, true);
  listen(document, 'scroll', scheduleRefresh, { capture: true, passive: true });
  listen(document, 'visibilitychange', boundary);
  listen(window, 'focus', boundary);
  listen(window, 'blur', boundary);
  listen(window, 'pagehide', () => {
    settle();
    pageActive = false;
    lastInput = null;
    boundary();
    if (outbox.length) void pump();
  });
  listen(window, 'pageshow', () => {
    lastSample = TrackerCore.asPageTime(performance.now());
    pageActive = true;
    boundary();
  });
  for (const type of ['c3:route-change', 'popstate', 'hashchange']) listen(window, type, refresh);
  const interval = setInterval(() => {
    if (!extensionAPI.runtime?.id) {
      stop();
      return;
    }
    if (stopped || updating) return;
    if (outbox.length || (pageActive && document.visibilityState === 'visible' && document.hasFocus())) {
      refresh();
      if (
        outbox.length ||
        segments.length ||
        actions.length ||
        (syncPending && TrackerCore.asPageTime(performance.now()) >= syncRetryAt)
      )
        flush();
    }
  }, 5000);
  function stop() {
    stopped = true;
    scrollFriction.setSpeed(1);
    clearInterval(interval);
    clearRefreshTimer();
    syncObserver();
    for (const [target, type, fn, options] of listeners) target.removeEventListener(type, fn, options);
    listeners.length = 0;
    watchFrames([]);
    extensionAPI.runtime.onMessage.removeListener(receive);
  }
  function receive(message, sender, respond) {
    if (message.type === 'drain-tracker' && sender.id === extensionAPI.runtime.id && !stopped) {
      settle();
      queuePacket();
      respond({ packets: outbox });
      return;
    }
    if (message.type === 'refresh' && !stopped && !updating) {
      refresh();
      void pump();
    }
  }
  extensionAPI.runtime.onMessage.addListener(receive);
  ContentLifecycle.register('tracker', {
    async prepare(force) {
      if (
        !force &&
        enabled &&
        pageActive &&
        document.hasFocus() &&
        document.visibilityState === 'visible' &&
        lastInput !== null &&
        TrackerCore.millisecondsBetween(lastInput, TrackerCore.asPageTime(performance.now())) < INPUT_ACTIVE_DURATION
      )
        return false;
      settle();
      resetInput();
      if (!updating) activeBeforeUpdate = pageActive;
      updating = true;
      pageActive = false;
      scrollFriction.setSpeed(1);
      syncObserver();
      await pump();
      queuePacket();
      await pump();
      return outbox.length === 0;
    },
    resume() {
      if (!stopped && updating) {
        updating = false;
        pageActive = activeBeforeUpdate;
        resetInput();
        refresh();
      }
    },
    stop
  });
  refresh();
  void pump();
})();
