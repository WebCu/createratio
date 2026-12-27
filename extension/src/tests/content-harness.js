'use strict';
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');
const C = require('../../core/core.js');
const TrackerCore = require('../../core/tracker-core.js');
const integrations = require('../../sites/index.js');
const { accessState } = require('./ui-harness.js');
const { Element, xFixture, linkedinFixture } = require('../../sites/test-support.js');

function catalogWithIntegration(catalog, integration) {
  return {
    ...catalog,
    get: id => (integration?.id === id ? integration : catalog.get(id)),
    validVettedSiteId: id => (catalog.validSiteId(id) && integration?.id === id) || catalog.validVettedSiteId(id),
    forURL: raw => integration || catalog.forURL(raw)
  };
}

async function tracker(browser = 'chrome', options = {}) {
  let now = 0,
    focused = true,
    interval,
    timerId = 0;
  const base = new Date(2026, 9, 11, 12).getTime(),
    events = {},
    packets = [],
    messages = [],
    observers = [],
    timers = new Map(),
    runtimeListeners = new Set();
  function listen(type, fn) {
    if (!(events[type] ||= []).includes(fn)) events[type].push(fn);
  }
  function unlisten(type, fn) {
    events[type] = (events[type] || []).filter(listener => listener !== fn);
  }
  const elements = [],
    warnings = [];
  const url = options.url || 'https://x.com/home';
  const fixture = options.fixture
    ? options.fixture({ url, listen })
    : C.siteForURL(url) === 'linkedin'
      ? linkedinFixture({ url, message: options.message, standalonePost: options.standalonePost, listen })
      : xFixture({ url, action: options.action, listen });
  const doc = fixture.document,
    location = fixture.location;
  doc.hasFocus = () => focused;
  doc.removeEventListener = unlisten;
  doc.scrollingElement = Object.assign(doc.documentElement, {
    scrollTop: 1000,
    scrollLeft: 0,
    scrollHeight: 10000,
    clientHeight: 1000,
    scrollBy({ top, left = 0 }) {
      this.scrollTop = Math.max(0, Math.min(this.scrollHeight - this.clientHeight, this.scrollTop + Math.trunc(top)));
      this.scrollLeft += left;
    }
  });
  doc.createElement = () => {
    const node = new Element([], '', listen);
    elements.push(node);
    return node;
  };
  let snapshot = options.snapshot || { day: {}, settings: C.DEFAULT_SETTINGS };
  const context = vm.createContext({
    TrackerCore: {
      ...TrackerCore,
      localDate: () => TrackerCore.localDate(new Date(base + now)),
      trackingEnabled: (id, settings) =>
        TrackerCore.trackingEnabled(id, settings) ||
        (options.integration?.id === id && settings.trackedSites?.includes(id))
    },
    Sites: catalogWithIntegration(integrations, options.integration),
    URL,
    ScrollFriction: require('../content/scroll-friction.js'),
    PageQueries: require('../content/dom.js'),
    Element,
    getComputedStyle: node => ({
      ...fixture.getComputedStyle(node),
      overflowY: node.style.overflowY || 'visible',
      overflowX: node.style.overflowX || 'visible'
    }),
    document: doc,
    location,
    window: { addEventListener: listen, removeEventListener: unlisten },
    crypto: { randomUUID: () => crypto.randomUUID() },
    performance: {
      now() {
        const sample = now;
        now += options.sampleStep || 0;
        return sample;
      }
    },
    Date: { now: () => base + now + (options.wallOffset || 0) },
    console: {
      ...console,
      warn(...args) {
        warnings.push(args);
      }
    },
    MutationObserver: class {
      constructor(fn) {
        this.fn = fn;
        this.target = null;
        this.options = null;
        this.observeCalls = 0;
        this.disconnectCalls = 0;
        this.callbackCalls = 0;
        observers.push(this);
        options.observeMutations?.(records => {
          if (!this.target) return;
          this.callbackCalls++;
          this.fn(records, this);
        }, this);
      }
      observe(target, config) {
        this.target = target;
        this.options = config;
        this.observeCalls++;
      }
      disconnect() {
        this.target = null;
        this.options = null;
        this.disconnectCalls++;
      }
    },
    setInterval(fn) {
      interval = fn;
      return 1;
    },
    clearInterval() {},
    setTimeout(fn) {
      const id = ++timerId;
      timers.set(id, fn);
      options.scheduleTimeout?.(() => {
        if (!timers.delete(id)) return;
        fn();
      });
      return id;
    },
    clearTimeout(id) {
      timers.delete(id);
    },
    [browser]: {
      runtime: {
        id: 'extension',
        onMessage: {
          addListener(fn) {
            runtimeListeners.add(fn);
          },
          removeListener(fn) {
            runtimeListeners.delete(fn);
          }
        },
        async sendMessage(message) {
          messages.push(structuredClone(message));
          if (options.forward) return options.forward(message);
          if (message.type === 'ingest') {
            options.attempts?.push(structuredClone(message));
            if (options.failIngest) throw new Error('History storage is full');
            packets.push(structuredClone(message));
            for (const { action } of message.actions) {
              snapshot.day[message.site] ||= {};
              snapshot.day[message.site][action] = (snapshot.day[message.site][action] || 0) + 1;
            }
          }
          const access =
            snapshot.access ||
            Object.fromEntries(C.SITES.filter(site => site.gated).map(site => [site.id, { remainingMs: 300000 }]));
          const reply = {
            ok: true,
            date: C.localDate(new Date(base + now)),
            websiteTimeEnabled: false,
            ...structuredClone(snapshot),
            settings: C.settingsSnapshot(snapshot.settings),
            access: Object.fromEntries(Object.entries(access).map(([site, state]) => [site, accessState(site, state)]))
          };
          return options.reply ? options.reply(message, reply) : reply;
        }
      }
    }
  });
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../shared/messages.js'), 'utf8'), context);
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../content/lifecycle.js'), 'utf8'), context);
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../content/content.js'), 'utf8'), context);
  options.beforeReady?.((type, event) => {
    for (const fn of events[type] || []) fn({ type, ...event });
  });
  await new Promise(resolve => setImmediate(resolve));
  return {
    packets,
    messages,
    elements,
    warnings,
    observers,
    document: doc,
    editor: fixture.editor,
    button: fixture.button,
    mutate(records = []) {
      let delivered = 0;
      for (const observer of observers) {
        if (!observer.target) continue;
        observer.callbackCalls++;
        delivered++;
        observer.fn(records, observer);
      }
      return delivered;
    },
    async reinject() {
      for (const file of ['lifecycle.js', 'content.js'])
        vm.runInContext(fs.readFileSync(path.join(__dirname, '../content', file), 'utf8'), context);
      await new Promise(resolve => setImmediate(resolve));
    },
    notify() {
      for (const listener of runtimeListeners) listener({ type: 'refresh' }, { id: 'extension' }, () => {});
    },
    command(message) {
      return new Promise(resolve => {
        for (const listener of runtimeListeners) listener(message, { id: 'extension' }, resolve);
      });
    },
    listenerCount: type => (events[type] || []).length,
    wheel(deltaY, extra = {}) {
      const event = {
        type: 'wheel',
        isTrusted: true,
        cancelable: true,
        defaultPrevented: false,
        deltaY,
        deltaX: 0,
        deltaMode: 0,
        target: fixture.body,
        preventDefault() {
          if (this.cancelable) this.defaultPrevented = true;
        },
        composedPath() {
          const nodes = [];
          for (let node = this.target; node; node = node.parentElement) nodes.push(node);
          return [...nodes, doc];
        },
        ...extra
      };
      for (const fn of [...(events.wheel || [])]) fn(event);
      return event;
    },
    setSnapshot(value) {
      snapshot = value;
      for (const listener of runtimeListeners) listener({ type: 'refresh' }, { id: 'extension' }, () => {});
    },
    event(type, event) {
      for (const fn of events[type] || []) fn({ type, ...event });
    },
    setNow(n) {
      now = n;
    },
    input(trusted = true) {
      for (const fn of events.keydown) fn({ isTrusted: trusted });
    },
    focus(value) {
      focused = value;
      for (const fn of events[value ? 'focus' : 'blur']) fn({});
    },
    visible(value) {
      doc.visibilityState = value ? 'visible' : 'hidden';
      for (const fn of events.visibilitychange) fn({});
    },
    route(url, create) {
      location.href = url;
      location.pathname = new URL(url).pathname;
      doc.activeElement = create ? fixture.editor : fixture.body;
      for (const fn of events['c3:route-change']) fn({});
    },
    async tick() {
      interval();
      await new Promise(resolve => setImmediate(resolve));
    }
  };
}
module.exports = { tracker, catalogWithIntegration };
