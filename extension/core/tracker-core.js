(function (root, factory) {
  const api = factory(typeof module === 'object' && module.exports ? require('../sites/index.js') : root.Sites);
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.TrackerCore = api;
})(globalThis, function (integrations) {
  'use strict';
  const catalog = /** @type {typeof Sites} */ (integrations);
  const { sites: SITES } = catalog;
  const SCROLL_FRICTION_LIMITS = { minStrength: 50, maxStrength: 95, step: 5 };
  const DEFAULT_SCROLL_FRICTION_STRENGTH = /** @type {ScrollFrictionStrength} */ (50);
  const DELIVERY_LIMITS = { maxPackets: 64, maxItems: 64, maxSeconds: 3600, maxIdLength: 100, receiptLimit: 512 };
  const DEFAULT_TRACKED_SITES = /** @type {string[]} */ (
    SITES.filter(site => site.defaultEnabled).map(site => site.id)
  );
  /** @param {Milliseconds} milliseconds */
  function secondsFromMilliseconds(milliseconds) {
    return /** @type {Seconds} */ (milliseconds / 1000);
  }
  /** @param {Seconds} seconds */
  function millisecondsFromSeconds(seconds) {
    return /** @type {Milliseconds} */ (seconds * 1000);
  }
  /** @param {number} milliseconds */
  function asMilliseconds(milliseconds) {
    return /** @type {Milliseconds} */ (milliseconds);
  }
  /** @param {number} time */
  function asEpochTime(time) {
    return /** @type {EpochTime} */ (time);
  }
  /** @param {number} time */
  function asPageTime(time) {
    return /** @type {PageTime} */ (time);
  }
  /**
   * @template {EpochTime | PageTime} T
   * @param {T} time
   * @param {Milliseconds} duration
   * @returns {T}
   */
  function timeAfter(time, duration) {
    return /** @type {T} */ (time + duration);
  }
  /**
   * @template {EpochTime | PageTime} T
   * @param {T} start
   * @param {NoInfer<T>} end
   */
  function millisecondsBetween(start, end) {
    return asMilliseconds(end - start);
  }
  /**
   * @param {EpochTime} epochTime
   * @param {PageTime} pageTime
   */
  function pageOriginFromClocks(epochTime, pageTime) {
    return asEpochTime(epochTime - pageTime);
  }
  /**
   * @param {PageTime} pageTime
   * @param {EpochTime} pageOrigin
   */
  function epochTimeFromPageTime(pageTime, pageOrigin) {
    return asEpochTime(pageOrigin + pageTime);
  }
  /** @returns {value is ScrollFrictionStrength} */
  function validScrollFrictionStrength(value) {
    return (
      Number.isInteger(value) &&
      value >= SCROLL_FRICTION_LIMITS.minStrength &&
      value <= SCROLL_FRICTION_LIMITS.maxStrength &&
      value % SCROLL_FRICTION_LIMITS.step === 0
    );
  }
  /**
   * @param {unknown} value
   * @returns {value is Record<string, unknown>}
   */
  function isRecord(value) {
    return value !== null && typeof value === 'object' && !Array.isArray(value);
  }
  function trackingSelection(settings) {
    const selected = isRecord(settings) ? settings.trackedSites : undefined;
    return selected === undefined ? DEFAULT_TRACKED_SITES : Array.isArray(selected) ? selected : [];
  }
  function trackingEnabled(site, settings = {}) {
    return SITES.some(definition => definition.id === site) && trackingSelection(settings).includes(site);
  }
  function localDate(date = new Date()) {
    return /** @type {LocalDate} */ (
      `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
    );
  }
  /** @returns {value is LocalDate} */
  function validLocalDate(value) {
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
    const [year, month, day] = value.split('-').map(Number);
    const date = new Date(0);
    date.setHours(12, 0, 0, 0);
    date.setFullYear(year, month - 1, day);
    return (
      value.length === 10 && date.getFullYear() === year && date.getMonth() === month - 1 && date.getDate() === day
    );
  }
  /** @param {{ start: PageTime, end: PageTime, lastInput: PageTime | null, visible: boolean, focused: boolean, mode: string }} sample */
  function activeMilliseconds({ start, end, lastInput, visible, focused, mode }) {
    if (
      lastInput === null ||
      !visible ||
      !focused ||
      !['create', 'consume'].includes(mode) ||
      end < start ||
      end - start > 15000
    )
      return 0;
    return Math.max(0, Math.min(end, lastInput + 30000) - Math.max(start, lastInput));
  }
  /**
   * @param {EpochTime} start
   * @param {EpochTime} end
   */
  function splitInterval(start, end) {
    const parts = [];
    for (let cursor = start; cursor < end; ) {
      const date = new Date(cursor);
      const midnight = new Date(date.getFullYear(), date.getMonth(), date.getDate() + 1).getTime();
      const partEnd = asEpochTime(Math.min(end, midnight));
      parts.push({ date: localDate(date), sec: secondsFromMilliseconds(millisecondsBetween(cursor, partEnd)) });
      cursor = partEnd;
    }
    return parts;
  }
  return {
    DELIVERY_LIMITS,
    SCROLL_FRICTION_LIMITS,
    DEFAULT_SCROLL_FRICTION_STRENGTH,
    DEFAULT_TRACKED_SITES,
    validScrollFrictionStrength,
    secondsFromMilliseconds,
    millisecondsFromSeconds,
    asMilliseconds,
    asEpochTime,
    asPageTime,
    timeAfter,
    millisecondsBetween,
    pageOriginFromClocks,
    epochTimeFromPageTime,
    trackingEnabled,
    localDate,
    validLocalDate,
    activeMilliseconds,
    splitInterval
  };
});
