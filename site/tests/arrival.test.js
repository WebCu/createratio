'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '../arrival.js'), 'utf8');

test('the opening has a native continuation to existing content without JavaScript', () => {
  const html = fs.readFileSync(path.join(__dirname, '../index.html'), 'utf8');
  const opening = html.match(/<section class="arrival"[\s\S]*?<\/section>/);
  assert.ok(opening);
  const continuation = opening[0].match(/<a class="scroll-hint" href="#([^"]+)"[^>]*>/);
  assert.ok(continuation);
  assert.doesNotMatch(continuation[0], /hidden/);
  assert.match(html, new RegExp(`id="${continuation[1]}"`));
  assert.match(opening[0], /<span>[^<]+<\/span>/);
  assert.match(opening[0], /<svg[^>]+aria-hidden="true"/);
  assert.match(opening[0], /<div class="distractions" aria-hidden="true">/);
});

test('continuation is immediately available without a discovery timer, including on return', () => {
  for (const options of [{}, { reduced: true }, { supportsMask: false }, { scrollY: 100 }]) {
    const h = harness(options);
    assert.equal(h.scrollHint.hidden, false);
    assert.equal(h.timers.size, 0);
    h.advance(8000);
    h.scroll(100);
    h.scroll(0);
    assert.equal(h.scrollHint.hidden, false);
    assert.equal(h.timers.size, 0);
    assert.equal(h.scrolls.length, 0);
  }
});

test('the scroll cue animations respect reduced motion', () => {
  const css = fs.readFileSync(path.join(__dirname, '../styles.css'), 'utf8');
  assert.match(css, /@media \(prefers-reduced-motion: no-preference\)\s*\{\s*\.scroll-hint\s*\{/);
});

test('hover wiggle is limited to opening distractions, not the stats card', () => {
  const css = fs.readFileSync(path.join(__dirname, '../styles.css'), 'utf8');
  assert.match(css, /\.distractions span:hover\s*\{\s*animation: card-alarm/);
  assert.doesNotMatch(css, /\.example:hover/);
});

test('the opening stage matches reveal height by default and gates sticky overlap on arrival.js', () => {
  const html = fs.readFileSync(path.join(__dirname, '../index.html'), 'utf8');
  const css = fs.readFileSync(path.join(__dirname, '../styles.css'), 'utf8');
  assert.match(html, /<script src="arrival\.js"><\/script>/);
  assert.match(css, /^\.arrival-stage\s*\{[^}]*height:\s*var\(--arrival-height\);/m);
  assert.doesNotMatch(css, /^\.arrival-stage\s*\{[^}]*height:\s*min\(90vh,\s*800px\);/m);
  assert.doesNotMatch(css, /@media \(scripting: enabled\)/);
  assert.match(css, /^\.has-arrival \.arrival-stage\s*\{[^}]*position:\s*sticky;/m);
  assert.match(css, /^\.has-arrival \.page\s*\{[^}]*margin-top:\s*calc\(-1 \* var\(--arrival-height\)\);/m);
});

test('clicking the cue slowly reveals the homepage and stops at the end of the opening', () => {
  const h = harness();
  h.flush();
  assert.equal(h.clickHint().defaultPrevented, true);
  h.step(700);
  assert.ok(h.window.scrollY > 0 && h.window.scrollY < 144);
  assert.equal(h.scrollHint.hidden, false);
  h.step(700);
  assert.equal(h.window.scrollY, 144);
  assert.equal(h.focusCalls.length, 0);
  h.step(0);
  assert.ok(parseFloat(h.properties.get('--aperture')) > 400);
  h.step(1400);
  h.flush();
  assert.equal(h.window.scrollY, 288);
  assert.ok(h.arrivalClasses.has('is-open'));
  assert.equal(h.frames.size, 0);
  assert.equal(h.focusCalls.length, 1);
  assert.equal(h.focusCalls[0].preventScroll, true);
});

test('manual input interrupts the automatic scroll without blocking native input', () => {
  for (const name of ['wheel', 'touchstart', 'pointerdown', 'keydown']) {
    const h = harness();
    h.flush();
    h.clickHint();
    h.step(700);
    h.windowEvents[name].fn({ key: 'ArrowDown' });
    const position = h.window.scrollY;
    h.step(2800);
    assert.equal(h.window.scrollY, position, name);
    assert.equal(h.frames.size, 0);
    assert.equal(h.focusCalls.length, 0);
  }
});

test('resize or a reduced-motion change stops an automatic scroll', () => {
  for (const cancel of [h => h.windowEvents.resize.fn(), h => h.changeMotion(true)]) {
    const h = harness();
    h.flush();
    h.clickHint();
    h.step(700);
    cancel(h);
    const position = h.window.scrollY;
    h.step(2800);
    assert.equal(h.window.scrollY, position);
    assert.equal(h.frames.size, 0);
    assert.equal(h.focusCalls.length, 0);
  }
});

test('static and reduced-motion continuation keep native anchor navigation', () => {
  for (const options of [{ reduced: true }, { supportsMask: false }, { compact: true }]) {
    const h = harness(options);
    assert.equal(h.clickHint().defaultPrevented, false);
    assert.equal(h.scrolls.length, 0);
    assert.equal(h.frames.size, 0);
    assert.equal(h.focusCalls.length, 0);
  }
});

test('switching to a compact viewport cancels the reveal until there is room again', () => {
  const h = harness();
  h.flush();
  assert.equal(h.clickHint().defaultPrevented, true);
  h.step(700);
  const position = h.window.scrollY;
  h.resizeCompact(true);
  h.step(2800);
  assert.equal(h.window.scrollY, position);
  assert.equal(h.classes.has('has-arrival'), false);
  assert.equal(h.clickHint().defaultPrevented, false);
  assert.equal(h.frames.size, 0);
  h.resizeCompact(false);
  h.flush();
  assert.equal(h.classes.has('has-arrival'), true);
  assert.equal(h.clickHint().defaultPrevented, true);
});

test('modified and non-primary clicks keep native link behavior without starting a reveal', () => {
  for (const click of [{ ctrlKey: true }, { metaKey: true }, { shiftKey: true }, { altKey: true }, { button: 1 }]) {
    const h = harness();
    h.flush();
    assert.equal(h.clickHint(click).defaultPrevented, false);
    h.step(2800);
    assert.equal(h.focusCalls.length, 0);
    assert.equal(h.scrolls.length, 0);
    assert.equal(h.frames.size, 0);
  }
});

function harness({
  reduced = false,
  supportsMask = true,
  compact = false,
  hash = '',
  scrollY = 0,
  readyState = 'interactive',
  missingElements = false,
  throwOnInit = false,
  seen = false,
  throwStorage = false
} = {}) {
  const frames = new Map();
  const timers = new Map();
  let now = 0;
  let nextTimer = 1;
  const storage = new Map(seen ? [['createratio.arrivalSeen', '1']] : []);
  const hintEvents = {};
  const replayEvents = {};
  const hintFocusCalls = [];
  const scrollHint = {
    hidden: false,
    focus(options) {
      hintFocusCalls.push(options);
    },
    addEventListener(name, fn) {
      hintEvents[name] = fn;
    }
  };
  const replayLink = {
    addEventListener(name, fn) {
      replayEvents[name] = fn;
    }
  };
  const windowEvents = {};
  const documentEvents = {};
  const classes = new Set();
  const arrivalClasses = new Set();
  const properties = new Map();
  const scrolls = [];
  let nextFrame = 1;
  let motionChange;
  const classList = values => ({
    toggle(name, enabled) {
      if (enabled) values.add(name);
      else values.delete(name);
    },
    remove(name) {
      values.delete(name);
    }
  });
  let storageWrites = 0;
  const localStorage = {
    getItem(key) {
      if (throwStorage) throw new Error('storage disabled');
      return storage.has(key) ? storage.get(key) : null;
    },
    setItem(key, value) {
      if (throwStorage) throw new Error('storage disabled');
      storageWrites += 1;
      storage.set(key, String(value));
    },
    removeItem(key) {
      if (throwStorage) throw new Error('storage disabled');
      storage.delete(key);
    }
  };
  const window = {
    scrollY,
    innerWidth: 1280,
    location: { hash },
    localStorage,
    matchMedia: query => (query.includes('prefers-reduced-motion') ? motion : { matches: compact }),
    getComputedStyle: () => {
      if (throwOnInit) throw new Error('init failure');
      return { getPropertyValue: name => (name === '--arrival-layout' && compact ? 'compact' : '') };
    },
    addEventListener(name, fn, options) {
      windowEvents[name] = { fn, options };
    },
    scrollTo(options) {
      scrolls.push(options);
      window.scrollY = options.top;
      windowEvents.scroll.fn();
    }
  };
  const motion = {
    matches: reduced,
    addEventListener(name, fn) {
      assert.equal(name, 'change');
      motionChange = fn;
    }
  };
  const arrival = {
    offsetHeight: 1188,
    getBoundingClientRect: () => ({ top: -window.scrollY }),
    style: { setProperty: (name, value) => properties.set(name, String(value)) },
    classList: classList(arrivalClasses)
  };
  const stage = { offsetHeight: 900 };
  const pageLink = {};
  const space = {
    contains: target => target === pageLink || target === main,
    getBoundingClientRect: () => ({ top: 800 - window.scrollY })
  };
  const anchorCalls = [];
  const anchor = {
    scrollIntoView(options) {
      anchorCalls.push(options);
      window.scrollY = 800;
      windowEvents.scroll.fn();
    }
  };
  const focusCalls = [];
  const main = {
    scrollIntoView: anchor.scrollIntoView,
    focus(options) {
      focusCalls.push(options);
      documentEvents.focusin({ target: main });
    }
  };
  const document = {
    readyState,
    documentElement: { classList: classList(classes) },
    querySelector: selector =>
      missingElements
        ? null
        : {
            '.arrival': arrival,
            '.arrival-stage': stage,
            '#your-space': space,
            '.scroll-hint': scrollHint,
            '[data-replay-intro]': replayLink
          }[selector],
    getElementById: id => (id === 'main' ? main : ['install', 'your-space'].includes(id) ? anchor : null),
    addEventListener(name, fn) {
      documentEvents[name] = fn;
    },
    removeEventListener(name, fn) {
      if (documentEvents[name] === fn) delete documentEvents[name];
    }
  };
  vm.runInNewContext(source, {
    window,
    document,
    CSS: { supports: () => supportsMask },
    performance: { now: () => now },
    requestAnimationFrame(fn) {
      const id = nextFrame++;
      frames.set(id, fn);
      return id;
    },
    cancelAnimationFrame(id) {
      frames.delete(id);
    },
    setTimeout(fn, delay) {
      const id = nextTimer++;
      timers.set(id, { fn, at: now + delay });
      return id;
    },
    clearTimeout(id) {
      timers.delete(id);
    }
  });
  function flush() {
    while (frames.size) {
      const [id, fn] = frames.entries().next().value;
      frames.delete(id);
      fn(now);
    }
  }
  function scroll(top) {
    window.scrollY = top;
    windowEvents.scroll.fn();
  }
  return {
    frames,
    windowEvents,
    documentEvents,
    classes,
    arrivalClasses,
    properties,
    scrolls,
    window,
    document,
    arrival,
    stage,
    pageLink,
    anchorCalls,
    focusCalls,
    flush,
    scroll,
    scrollHint,
    hintFocusCalls,
    replayLink,
    storage,
    get storageWrites() {
      return storageWrites;
    },
    timers,
    clickReplay(options = {}) {
      const event = {
        button: 0,
        defaultPrevented: false,
        preventDefault() {
          this.defaultPrevented = true;
        },
        ...options
      };
      replayEvents.click(event);
      return event;
    },
    clickHint(options = {}) {
      const event = {
        button: 0,
        defaultPrevented: false,
        preventDefault() {
          this.defaultPrevented = true;
        },
        ...options
      };
      hintEvents.click(event);
      return event;
    },
    step(milliseconds) {
      now += milliseconds;
      const pending = [...frames.values()];
      frames.clear();
      for (const fn of pending) fn(now);
    },
    advance(milliseconds) {
      now += milliseconds;
      for (const [id, timer] of timers) {
        if (timer.at <= now) {
          timers.delete(id);
          timer.fn();
        }
      }
    },
    changeMotion(value) {
      motion.matches = value;
      motionChange();
    },
    resizeCompact(value) {
      compact = value;
      windowEvents.resize.fn();
    }
  };
}

test('a short native scroll opens the page, and scrolling back restores the opening', () => {
  const h = harness();
  h.flush();
  assert.ok(h.classes.has('has-arrival'));
  assert.equal(h.properties.get('--aperture'), '0px');
  assert.equal(h.properties.get('--thought-opacity'), '1');
  assert.equal(h.scrolls.length, 0);
  assert.equal(h.windowEvents.scroll.options.passive, true);
  assert.equal(h.windowEvents.wheel.options.passive, true);
  assert.equal(h.windowEvents.touchstart.options.passive, true);

  h.scroll(144);
  h.flush();
  assert.ok(parseFloat(h.properties.get('--aperture')) > 400);
  assert.equal(h.properties.get('--thought-opacity'), '0');
  assert.equal(h.arrivalClasses.has('is-open'), false);
  h.scroll(288);
  h.flush();
  assert.ok(h.arrivalClasses.has('is-open'));
  assert.equal(h.properties.get('--noise-opacity'), '0');
  const endRadius = h.properties.get('--aperture');
  h.scroll(900);
  h.flush();
  assert.equal(h.properties.get('--aperture'), endRadius);
  h.scroll(0);
  h.flush();
  assert.equal(h.arrivalClasses.has('is-open'), false);
  assert.equal(h.properties.get('--thought-opacity'), '1');
  assert.equal(h.focusCalls.length, 0);
});

test('scroll updates are coalesced into one animation frame', () => {
  const h = harness();
  h.flush();
  for (let i = 1; i <= 10; i++) h.scroll(i * 20);
  assert.equal(h.frames.size, 1);
  h.flush();
  assert.equal(h.frames.size, 0);
});

test('keyboard focus reveals the page rather than leaving controls behind the opening', () => {
  const h = harness();
  h.flush();
  h.documentEvents.focusin({ target: {} });
  assert.equal(h.scrolls.length, 0);
  h.documentEvents.focusin({ target: h.pageLink });
  assert.equal(h.scrolls[0].top, 288);
  assert.equal(h.scrolls[0].behavior, 'instant');
  h.flush();
  assert.ok(h.arrivalClasses.has('is-open'));
});

test('reduced motion uses the static page and responds to preference changes', () => {
  const h = harness({ reduced: true });
  assert.equal(h.classes.has('has-arrival'), false);
  assert.equal(h.frames.size, 0);
  assert.equal(h.properties.size, 0);
  h.changeMotion(false);
  h.flush();
  assert.ok(h.classes.has('has-arrival'));
  h.scroll(288);
  assert.equal(h.frames.size, 1);
  h.changeMotion(true);
  assert.equal(h.frames.size, 0);
  assert.equal(h.classes.has('has-arrival'), false);
  assert.equal(h.arrivalClasses.has('is-open'), false);
  h.documentEvents.focusin({ target: h.pageLink });
  assert.equal(h.scrolls.length, 0);
});

test('browsers without CSS masks keep the readable static opening', () => {
  const h = harness({ supportsMask: false });
  h.scroll(200);
  assert.equal(h.classes.has('has-arrival'), false);
  assert.equal(h.frames.size, 0);
});

test('resize remeasures the scroll distance and aperture', () => {
  const h = harness();
  h.flush();
  h.window.innerWidth = 390;
  h.stage.offsetHeight = 600;
  h.arrival.offsetHeight = 792;
  h.windowEvents.resize.fn();
  h.scroll(192);
  h.flush();
  assert.ok(h.arrivalClasses.has('is-open'));
  assert.ok(parseFloat(h.properties.get('--aperture')) > Math.hypot(390, 600) / 2);
});

test('direct content and installation anchors survive enhanced and static layouts', () => {
  for (const hash of ['#install', '#main', '#your-space']) {
    for (const options of [{}, { reduced: true }, { supportsMask: false }]) {
      const h = harness({ hash, ...options });
      h.flush();
      assert.equal(h.anchorCalls.length, 1);
      assert.equal(h.anchorCalls[0].behavior, 'instant');
      assert.equal(h.focusCalls.length, 0);
      assert.equal(h.timers.size, 0);
      if (!options.reduced && options.supportsMask !== false) assert.ok(h.arrivalClasses.has('is-open'));
    }
  }
});

test('partial reveal clips the overlay aperture so revealed mobile links receive taps', () => {
  const css = fs.readFileSync(path.join(__dirname, '../styles.css'), 'utf8');
  assert.match(css, /\.has-arrival \.arrival-stage\s*\{[^}]*clip-path:\s*var\(--aperture-clip,\s*none\);/);

  const h = harness();
  h.window.innerWidth = 390;
  h.stage.clientWidth = 390;
  h.stage.offsetHeight = 844;
  h.arrival.offsetHeight = 1114;
  h.windowEvents.resize.fn();
  h.flush();
  assert.equal(h.properties.get('--aperture-clip'), 'none');

  h.scroll(135);
  h.flush();
  assert.equal(h.arrivalClasses.has('is-open'), false);
  const aperture = parseFloat(h.properties.get('--aperture'));
  const clip = h.properties.get('--aperture-clip');
  assert.equal(
    clip,
    `path(evenodd, "M0 0 H390 V844 H0 Z M${195 - aperture} 422 A${aperture} ${aperture} 0 1 0 ${195 + aperture} 422 A${aperture} ${aperture} 0 1 0 ${195 - aperture} 422 Z")`
  );

  h.scroll(0);
  h.flush();
  assert.equal(h.properties.get('--aperture-clip'), 'none');
});

test('pointer focus during partial reveal does not jump scroll while keyboard focus still reveals the page', () => {
  for (const input of ['pointerdown', 'touchstart']) {
    const h = harness();
    h.flush();
    h.scroll(144);
    h.flush();
    h.windowEvents[input].fn();
    h.documentEvents.focusin({ target: h.pageLink });
    assert.equal(h.scrolls.length, 0, input);
    assert.equal(h.window.scrollY, 144, input);

    h.windowEvents.keydown.fn({ key: 'Tab' });
    h.documentEvents.focusin({ target: h.pageLink });
    assert.equal(h.scrolls.length, 1, input);
    assert.equal(h.scrolls[0].top, 288, input);
    h.flush();
    assert.ok(h.arrivalClasses.has('is-open'), input);
  }
});

test('arrival.js enables reveal geometry before first paint, initializes at interactive before DOMContentLoaded, and restores static flow if initialization fails', () => {
  const ready = harness({ readyState: 'loading' });
  assert.equal(ready.classes.has('has-arrival'), true);
  assert.equal(ready.windowEvents.scroll, undefined);
  ready.documentEvents.readystatechange();
  assert.equal(ready.windowEvents.scroll, undefined);
  ready.document.readyState = 'interactive';
  ready.documentEvents.readystatechange();
  assert.equal(ready.classes.has('has-arrival'), true);
  assert.equal(typeof ready.windowEvents.scroll.fn, 'function');
  assert.equal(ready.documentEvents.readystatechange, undefined);
  assert.equal(ready.documentEvents.DOMContentLoaded, undefined);

  for (const options of [
    { readyState: 'loading', reduced: true },
    { readyState: 'loading', compact: true },
    { readyState: 'loading', supportsMask: false }
  ]) {
    const h = harness(options);
    assert.equal(h.classes.has('has-arrival'), false);
  }

  for (const options of [
    { readyState: 'loading', missingElements: true },
    { readyState: 'loading', throwOnInit: true }
  ]) {
    const h = harness(options);
    assert.equal(h.classes.has('has-arrival'), true);
    h.document.readyState = 'interactive';
    h.documentEvents.readystatechange();
    assert.equal(h.classes.has('has-arrival'), false);
  }
});

test('first visit records localStorage when revealed, returning visitors skip before first paint, and Replay intro restores it', () => {
  const first = harness();
  first.flush();
  assert.equal(first.classes.has('arrival-skipped'), false);
  assert.equal(first.classes.has('has-arrival'), true);
  assert.equal(first.storage.get('createratio.arrivalSeen'), undefined);
  first.scroll(288);
  first.flush();
  assert.equal(first.storage.get('createratio.arrivalSeen'), '1');

  const returning = harness({ readyState: 'loading', seen: true });
  assert.equal(returning.classes.has('arrival-skipped'), true);
  assert.equal(returning.classes.has('has-arrival'), false);
  returning.document.readyState = 'interactive';
  returning.documentEvents.readystatechange();
  assert.equal(returning.classes.has('arrival-skipped'), true);
  assert.equal(returning.classes.has('has-arrival'), false);
  assert.equal(returning.frames.size, 0);

  assert.equal(returning.clickReplay({ ctrlKey: true }).defaultPrevented, false);
  assert.equal(returning.classes.has('arrival-skipped'), true);

  assert.equal(returning.clickReplay().defaultPrevented, true);
  assert.equal(returning.storage.has('createratio.arrivalSeen'), false);
  assert.equal(returning.classes.has('arrival-skipped'), false);
  assert.equal(returning.classes.has('has-arrival'), true);
  assert.equal(returning.window.scrollY, 0);
  assert.equal(returning.hintFocusCalls.length, 1);
  assert.equal(returning.hintFocusCalls[0].preventScroll, true);

  const reduced = harness({ readyState: 'loading', reduced: true });
  assert.equal(reduced.classes.has('arrival-skipped'), true);
  assert.equal(reduced.classes.has('has-arrival'), false);

  const noStorage = harness({ throwStorage: true });
  noStorage.flush();
  assert.equal(noStorage.classes.has('has-arrival'), true);
  assert.equal(noStorage.classes.has('arrival-skipped'), false);

  const interrupted = harness();
  interrupted.flush();
  assert.equal(interrupted.clickHint().defaultPrevented, true);
  assert.equal(interrupted.storage.get('createratio.arrivalSeen'), undefined);
  interrupted.step(1400);
  interrupted.windowEvents.wheel.fn();
  interrupted.flush();
  assert.equal(interrupted.storage.get('createratio.arrivalSeen'), undefined);

  const compact = harness({ compact: true });
  assert.equal(compact.clickHint().defaultPrevented, false);
  assert.equal(compact.storage.get('createratio.arrivalSeen'), '1');

  for (const options of [{ compact: true }, { supportsMask: false }]) {
    const staticOpening = harness(options);
    staticOpening.scroll(400);
    assert.equal(staticOpening.storage.get('createratio.arrivalSeen'), undefined);
    staticOpening.scroll(800);
    staticOpening.scroll(1200);
    assert.equal(staticOpening.storage.get('createratio.arrivalSeen'), '1');
    assert.equal(staticOpening.storageWrites, 1);
  }
});
