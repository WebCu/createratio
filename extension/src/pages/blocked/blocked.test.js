'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');
const Core = require('../../../core/core.js');
const Sites = require('../../../sites/index.js');
const { accessState } = require('../../tests/ui-harness.js');
const { worker, gate, popupSender } = require('../../tests/background-harness.js');

function page(options = {}) {
  const site = Object.hasOwn(options, 'site') ? options.site : 'x';
  let now = options.now || 0,
    fail = !!options.fail,
    access = site && Sites.get(site) ? accessState(site) : null,
    title = '',
    renders = 0;
  const elements = {},
    intervals = {},
    sent = [],
    redirects = [],
    pending = new Set();
  const document = {
    hidden: !!options.hidden,
    events: {},
    addEventListener(event, fn) {
      this.events[event] = fn;
    },
    get title() {
      return title;
    },
    set title(value) {
      title = value;
      renders++;
    },
    body: {
      id: '',
      tagName: 'BODY',
      focus() {
        document.activeElement = this;
      }
    },
    getElementById: id => elements[id],
    createElement: element
  };
  document.activeElement = document.body;
  const panels = {
    reason: 'request',
    begin: 'request',
    'waiting-title': 'waiting',
    open: 'waiting',
    cancel: 'waiting',
    'active-title': 'active',
    return: 'active',
    'cancel-pending': 'active',
    end: 'active'
  };
  for (const [, id] of fs.readFileSync(path.join(__dirname, 'blocked.html'), 'utf8').matchAll(/id="([^"]+)"/g)) {
    let hidden = ['waiting', 'active', 'cancel-pending', 'error'].includes(id),
      disabled = ['reason', 'begin', 'open'].includes(id);
    elements[id] = {
      id,
      get hidden() {
        return hidden;
      },
      set hidden(value) {
        hidden = value;
        if (value && (document.activeElement === this || panels[document.activeElement.id] === id))
          document.activeElement = document.body;
      },
      get disabled() {
        return disabled;
      },
      set disabled(value) {
        disabled = value;
        if (value && document.activeElement === this) document.activeElement = document.body;
      },
      focus() {
        if (!this.disabled && !this.hidden && !elements[panels[id]]?.hidden) document.activeElement = this;
      },
      value: '',
      textContent: '',
      attributes: {},
      setAttribute(key, value) {
        this.attributes[key] = value;
      },
      events: {},
      addEventListener(event, fn) {
        this.events[event] = fn;
      },
      reportValidity() {
        return true;
      }
    };
  }
  let finishFill;
  const fillFinished = new Promise(resolve => {
    finishFill = resolve;
  });
  function element() {
    return {
      focus() {
        document.activeElement = this;
      },
      children: [],
      append(...children) {
        for (const child of children) {
          child.parent = this;
          this.children.push(child);
        }
      },
      setAttribute() {},
      remove() {
        this.parent.children = this.parent.children.filter(child => child !== this);
      },
      getAnimations() {
        return options.animate && this.className === 'refill-fill' ? [{ finished: fillFinished }] : [];
      }
    };
  }
  Object.assign(elements['active-countdown'], element());
  const saved = options.saved || new Map();
  const context = vm.createContext({
    Core,
    Sites,
    URL,
    URLSearchParams,
    Date: { now: () => now },
    Math: Object.assign(Object.create(Math), { random: () => options.random ?? 0 }),
    localStorage: {
      getItem(key) {
        if (options.storageUnavailable) throw new Error('Storage unavailable');
        return saved.get(key) ?? null;
      },
      setItem(key, value) {
        if (options.storageUnavailable) throw new Error('Storage unavailable');
        saved.set(key, String(value));
      }
    },
    document,
    location: { search: site ? '?site=' + site : '', replace: url => redirects.push(url) },
    addEventListener() {},
    setInterval(fn, ms) {
      intervals[ms] = fn;
    },
    setTimeout() {},
    clearTimeout() {},
    chrome: {
      storage: { onChanged: { addListener() {} } },
      runtime: {
        async sendMessage(message) {
          sent.push(structuredClone(message));
          if (options.beforeReply) await options.beforeReply(message);
          if (options.send) {
            const reply = options.send(message);
            pending.add(reply);
            try {
              return await reply;
            } finally {
              pending.delete(reply);
            }
          }
          if (Object.hasOwn(options, 'reply')) return options.reply;
          if (fail) return { ok: false, error: 'Unable to check access.' };
          if (message.type === 'access-begin') {
            if (Core.intentionFromText(message.reason) === null)
              return { ok: false, error: 'Write a specific intention of 20–280 characters.' };
            access = { ...access, readyAt: now + access.waitSeconds * 1000 };
          }
          if (message.type === 'access-open' && !access.remainingMs) {
            if (!access.readyAt || now < access.readyAt)
              return { ok: false, error: 'Finish the waiting period before opening the site.' };
            access = {
              ...access,
              readyAt: null,
              remainingMs: access.sessionMinutes * 60000,
              expiresAt: null,
              refilledAt: now
            };
          }
          if (message.type === 'access-cancel' || message.type === 'access-end')
            access = { ...access, readyAt: null, expiresAt: null, remainingMs: 0 };
          return {
            ok: true,
            access: { [site]: structuredClone(access) },
            intentionHistoryEnabled: options.intentionHistoryEnabled === true
          };
        }
      }
    }
  });
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../../shared/messages.js'), 'utf8'), context);
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../../shared/refill.js'), 'utf8'), context);
  vm.runInContext(fs.readFileSync(path.join(__dirname, 'blocked.js'), 'utf8'), context);
  return {
    elements,
    document,
    sent,
    redirects,
    intervals,
    finishFill,
    get renders() {
      return renders;
    },
    setVisibility(hidden) {
      document.hidden = hidden;
      document.events.visibilitychange?.();
    },
    set now(value) {
      now = value;
    },
    set fail(value) {
      fail = value;
    },
    set access(value) {
      access = { ...access, ...value };
    },
    async flush() {
      await Promise.all([...pending]);
      await new Promise(resolve => setImmediate(resolve));
    },
    submit() {
      elements.request.events.submit({ preventDefault() {} });
    },
    click(id) {
      elements[id].focus();
      elements[id].events.click();
    }
  };
}
test('acknowledged intention moves focus to the waiting heading, not on later renders', async () => {
  const p = page();
  await p.flush();
  assert.equal(p.document.activeElement, p.document.body, 'initial loading must not move focus');
  p.elements.reason.value = 'Reply to Alex about our launch, then leave.';
  p.elements.begin.focus();
  p.submit();
  await p.flush();
  assert.equal(p.document.activeElement.id, 'waiting-title');
  p.elements.cancel.focus();
  p.now = 300000;
  p.intervals[1000]();
  p.intervals[5000]();
  await p.flush();
  assert.equal(p.elements.open.disabled, false);
  assert.equal(p.document.activeElement.id, 'cancel', 'readiness and polling must not move focus');
});

test('acknowledged cancel and end restore the cleared, enabled intention field', async () => {
  const p = page();
  await p.flush();
  p.elements.reason.value = 'Reply to Alex about our launch, then leave.';
  p.submit();
  await p.flush();
  p.click('cancel');
  await p.flush();
  assert.equal(p.elements.reason.value, '');
  assert.equal(p.elements.reason.disabled, false);
  assert.equal(p.document.activeElement.id, 'reason');
  p.access = { remainingMs: 60000 };
  p.intervals[5000]();
  await p.flush();
  p.elements.reason.value = 'An earlier intention.';
  p.click('end');
  await p.flush();
  assert.equal(p.elements.reason.value, '');
  assert.equal(p.elements.reason.disabled, false);
  assert.equal(p.document.activeElement.id, 'reason');
});

test('invalid intention feedback survives a successful status refresh and clears on edit', async () => {
  const p = page();
  await p.flush();
  const { reason, error, request, waiting } = p.elements;
  const invalid = 'short' + ' '.repeat(20);
  reason.value = invalid;
  p.submit();
  assert.equal(error.textContent, 'Write a specific intention of 20–280 characters.');
  assert.equal(error.hidden, false);
  assert.equal(
    p.sent.some(message => message.type === 'access-begin'),
    false
  );

  await p.intervals[5000]();
  assert.equal(p.sent.at(-1).type, 'access-status');
  assert.equal(reason.value, invalid);
  assert.equal(request.hidden, false);
  assert.equal(waiting.hidden, true);
  assert.equal(error.hidden, false, 'status success must not dismiss validation feedback');
  assert.equal(error.textContent, 'Write a specific intention of 20–280 characters.');

  reason.value = 'still short';
  reason.events.input();
  assert.equal(error.hidden, true);
  assert.equal(error.textContent, '');
});

test('editing an invalid intention does not dismiss a pending status error', async () => {
  const p = page();
  await p.flush();
  p.elements.reason.value = 'short' + ' '.repeat(20);
  p.submit();
  p.fail = true;
  await p.intervals[5000]();
  assert.equal(p.elements.error.textContent, 'Write a specific intention of 20–280 characters.');
  p.elements.reason.value = 'still short';
  p.elements.reason.events.input();
  assert.equal(p.elements.error.textContent, 'Unable to check access.');
  assert.equal(p.elements.error.hidden, false);
  p.fail = false;
  await p.intervals[5000]();
  assert.equal(p.elements.error.hidden, true);
});

test('failed intention preserves input and restores actionable focus after re-enabling controls', async () => {
  const p = page();
  await p.flush();
  p.fail = true;
  const intention = 'Reply to Alex about our launch, then leave.';
  p.elements.reason.value = intention;
  p.elements.begin.focus();
  p.submit();
  await p.flush();
  assert.equal(p.elements.reason.value, intention);
  assert.equal(p.elements.request.hidden, false);
  assert.equal(p.elements.begin.disabled, false);
  assert.equal(p.elements.error.hidden, false);
  assert.equal(p.document.activeElement.id, 'begin');
});

test('pending actions preserve focus deliberately moved to another control before acknowledgement', async () => {
  for (const [type, control, state] of [
    ['access-begin', 'begin', {}],
    ['access-cancel', 'cancel', { readyAt: 60000 }],
    ['access-end', 'end', { remainingMs: 60000 }],
    ['access-open', 'open', { readyAt: 1 }],
    ['access-status', 'return', { remainingMs: 60000 }]
  ]) {
    let release,
      hold = false;
    const acknowledged = new Promise(resolve => {
      release = resolve;
    });
    const p = page({
      async beforeReply(message) {
        if (hold && message.type === type) await acknowledged;
      }
    });
    await p.flush();
    p.now = 1000;
    p.access = state;
    p.intervals[5000]();
    await p.flush();
    p.elements.reason.value = 'Reply to Alex about our launch, then leave.';
    hold = true;
    if (control === 'begin') {
      p.elements.begin.focus();
      p.submit();
    } else p.click(control);
    const link = p.document.createElement('a');
    link.focus();
    release();
    await p.flush();
    assert.equal(p.document.activeElement, link, `${type} must respect the user's new focus`);
    if (control === 'open' || control === 'return')
      assert.deepEqual(p.redirects, ['https://x.com/home'], 'focus must not replace requested navigation');
  }
});

test('failed cancel, end and open retain the current view and an enabled recovery control', async () => {
  for (const [control, panel, state] of [
    ['cancel', 'waiting', { readyAt: 60000 }],
    ['end', 'active', { remainingMs: 60000 }],
    ['open', 'waiting', { readyAt: 1 }]
  ]) {
    const p = page();
    await p.flush();
    p.now = 1000;
    p.access = state;
    p.intervals[5000]();
    await p.flush();
    p.elements.reason.value = 'Keep this intention until the action succeeds.';
    p.fail = true;
    p.click(control);
    await p.flush();
    assert.equal(p.elements[panel].hidden, false);
    assert.equal(p.elements[control].disabled, false);
    assert.equal(p.elements.error.hidden, false);
    assert.equal(p.document.activeElement.id, control);
    assert.equal(p.elements.reason.value, 'Keep this intention until the action succeeds.');
    assert.deepEqual(p.redirects, []);
  }
});

test('passive wait restoration, readiness and active refreshes never move deliberate focus', async () => {
  const p = page();
  await p.flush();
  const link = p.document.createElement('a');
  link.focus();
  p.access = { readyAt: 60000 };
  p.intervals[5000]();
  await p.flush();
  assert.equal(p.document.activeElement, link);
  p.now = 660000;
  p.intervals[1000]();
  assert.equal(p.elements.open.disabled, false);
  assert.equal(p.document.activeElement, link);
  p.access = { remainingMs: 60000 };
  p.intervals[5000]();
  await p.flush();
  p.intervals[1000]();
  assert.equal(p.elements.active.hidden, false);
  assert.equal(p.document.activeElement, link);
});

test('gate stays closed on malformed replies and requires access for its requested site', async () => {
  for (const reply of [
    { ok: 'true', access: {} },
    { ok: true },
    { ok: true, access: { x: { remainingMs: '60000', goalAllowed: 'true' } } }
  ]) {
    const p = page({ reply });
    await p.flush();
    assert.equal(p.elements.begin.disabled, true);
    assert.deepEqual(p.redirects, []);
    assert.equal(p.elements.error.textContent, 'Unable to check access. The site stays blocked.');
  }
  const allGatedAccess = Object.fromEntries(
    Sites.sites.filter(entry => entry.gated).map(entry => [entry.id, accessState(entry.id)])
  );
  for (const options of [
    { reply: { ok: true, access: {} } },
    { site: null, reply: { ok: true, access: allGatedAccess } },
    { site: 'unknown', reply: { ok: true, access: allGatedAccess } }
  ]) {
    const p = page(options);
    await p.flush();
    assert.equal(p.elements.error.textContent, 'Open this page by visiting a supported site.');
    assert.equal(p.elements.error.hidden, false);
    assert.equal(p.elements.begin.disabled, true);
    assert.deepEqual(p.redirects, []);
  }
});
test('blocked-page refresh refuses Off-site navigation to malformed, unvetted, mismatched or credentialed homes', async () => {
  for (const { id } of Sites.sites.filter(site => site.gated)) {
    const valid = accessState(id, { enabled: false });
    const credentialURL = new URL(valid.home);
    credentialURL.username = 'user';
    const other = Sites.sites.find(site => site.gated && site.id !== id);
    for (const home of [
      'https://[/',
      'https://evil.test/',
      Sites.get(other.id).access.home,
      credentialURL.href,
      valid.home + '?redirect=https://evil.test/'
    ]) {
      const options = { site: id, reply: { ok: true, access: { [id]: { ...valid, home } } } };
      const p = page(options);
      await p.flush();
      assert.deepEqual(p.redirects, []);
      assert.equal(p.elements.error.textContent, 'Unable to check access. The site stays blocked.');
      assert.equal(p.elements.begin.disabled, true);
      p.click('return');
      await p.flush();
      assert.deepEqual(p.redirects, []);
      options.reply = { ok: true, access: { [id]: valid } };
      p.intervals[5000]();
      await p.flush();
      assert.deepEqual(p.redirects, [valid.home]);
    }
  }
});
test('gate explains whether intentions are saved before submission', async () => {
  const off = page();
  await off.flush();
  assert.match(off.elements['reason-hint'].textContent, /not saved/);
  const on = page({ intentionHistoryEnabled: true });
  await on.flush();
  assert.match(on.elements['reason-hint'].textContent, /saved on this device/);
});
test('gate stays disabled until it loads access and renders a blocked site accurately', async () => {
  const p = page();
  assert.equal(p.elements.begin.disabled, true);
  await p.flush();
  assert.equal(p.elements.begin.disabled, false);
  assert.equal(p.elements.reason.disabled, false);
  assert.ok(p.elements.heading.textContent.trim());
  assert.match(p.elements.description.textContent, /X/);
  assert.equal(p.elements.request.hidden, false);
  assert.equal(p.elements.waiting.hidden, true);
});
test('blocked messages vary across visits without repeating, but stay stable during countdown updates', async () => {
  const saved = new Map(),
    seen = new Set();
  let previous;
  for (let i = 0; i < 12; i++) {
    const p = page({ saved, random: i / 12 });
    await p.flush();
    const line = p.elements.heading.textContent;
    assert.notEqual(line, previous, 'consecutive visits must use different lines');
    p.intervals[1000]();
    p.intervals[5000]();
    await p.flush();
    assert.equal(p.elements.heading.textContent, line, 'do not rotate on each timer tick');
    seen.add(line);
    previous = line;
  }
  assert.ok(seen.size >= 4, 'use a varied set of messages');
});

test('playful gate stays usable with corrupt or unavailable presentation storage and fails closed without the worker', async () => {
  const fallback = page();
  await fallback.flush();
  for (const savedValue of ['not a number', '-1', '999999', '']) {
    const p = page({ saved: new Map([['c3-blocked-line-x', savedValue]]) });
    await p.flush();
    assert.equal(p.elements.heading.textContent, fallback.elements.heading.textContent);
    assert.equal(p.elements.begin.disabled, false);
  }
  const p = page({ storageUnavailable: true, fail: true });
  await p.flush();
  assert.equal(p.elements.heading.textContent, fallback.elements.heading.textContent);
  assert.equal(p.elements.begin.disabled, true);
  assert.equal(p.elements.error.hidden, false);
  assert.deepEqual(p.redirects, []);
});

test('gate shows goal-based access without a countdown and returns directly to the site', async () => {
  const p = page();
  await p.flush();
  p.access = { goalAllowed: true, remainingMs: 60000, refilledAt: 1000 };
  p.now = 1000;
  p.intervals[5000]();
  await p.flush();
  assert.equal(p.elements.heading.textContent, 'X is open.');
  assert.equal(p.elements.request.hidden, true);
  assert.equal(p.elements.waiting.hidden, true);
  assert.equal(p.elements.active.hidden, false);
  assert.equal(p.elements.end.hidden, true);
  assert.equal(p.elements.return.disabled, false);
  assert.match(p.elements['state-text'].textContent, /Above your daily goal/);
  assert.equal(
    p.elements['active-countdown'].children.length,
    0,
    'goal-based access does not show a timed-session refill'
  );
  assert.match(p.elements.description.textContent, /current daily target/);
  assert.doesNotMatch(p.elements.description.textContent, /1\.0/);
  p.click('return');
  await p.flush();
  assert.deepEqual(p.redirects, ['https://x.com/home']);
  assert.equal(
    p.sent.some(m => m.type === 'access-begin'),
    false
  );
  p.access = { goalAllowed: false, remainingMs: 0 };
  p.intervals[5000]();
  await p.flush();
  assert.equal(p.elements.active.hidden, true);
  assert.equal(p.elements.request.hidden, false);
});

test('gate lets users cancel a pending wait without ending goal-based access', async () => {
  const p = page();
  await p.flush();
  p.access = { readyAt: 60000 };
  p.intervals[5000]();
  await p.flush();
  assert.equal(p.elements.waiting.hidden, false);
  p.access = { goalAllowed: true };
  p.intervals[5000]();
  await p.flush();
  assert.equal(p.elements.waiting.hidden, true);
  assert.equal(p.elements['cancel-pending'].hidden, false);
  p.click('cancel-pending');
  await p.flush();
  assert.equal(p.sent.at(-1).type, 'access-cancel');
  assert.equal(p.elements['cancel-pending'].hidden, true);
  assert.equal(p.elements.active.hidden, false);
  assert.equal(p.document.activeElement.id, 'return');
  assert.deepEqual(p.redirects, []);
  p.access = { goalAllowed: false };
  p.intervals[5000]();
  await p.flush();
  assert.equal(p.elements.request.hidden, false);
});

test('an open session hides blocked-only instructions and restores them when the session ends', async () => {
  const p = page();
  await p.flush();
  assert.equal(p.elements['access-steps'].hidden, false);
  p.access = { remainingMs: 60000 };
  p.intervals[5000]();
  await p.flush();
  assert.equal(p.elements['access-steps'].hidden, true);
  assert.equal(p.elements.active.hidden, false);
  p.click('end');
  await p.flush();
  assert.equal(p.elements['access-steps'].hidden, false);
  assert.equal(p.elements.request.hidden, false);
});
test('gate validates trimmed intentions before contacting the worker', async () => {
  const p = page();
  await p.flush();
  assert.equal(p.elements.reason.minLength, Core.INTENTION_LIMITS.minLength);
  assert.equal(p.elements.reason.maxLength, Core.INTENTION_LIMITS.maxLength);
  for (const reason of ['', 'short', ' '.repeat(20), ' '.repeat(20) + 'short', 'a'.repeat(281)]) {
    p.elements.reason.value = reason;
    p.submit();
    await p.flush();
    assert.equal(
      p.sent.some(message => message.type === 'access-begin'),
      false
    );
    assert.equal(p.elements.error.textContent, 'Write a specific intention of 20–280 characters.');
    assert.equal(p.elements.waiting.hidden, true);
  }
  p.elements.reason.value = '  Reply to Alex about our launch, then leave.  ';
  p.submit();
  await p.flush();
  assert.equal(
    p.sent.find(message => message.type === 'access-begin').reason,
    'Reply to Alex about our launch, then leave.'
  );
  assert.equal(p.elements.error.hidden, true);
  assert.equal(p.elements.waiting.hidden, false);
});

test('gate counts down but never automatically opens access; confirmation navigates only after acknowledgement', async () => {
  const p = page();
  await p.flush();
  p.elements.reason.value = 'Reply to Alex about our launch, then leave.';
  p.submit();
  await p.flush();
  assert.equal(p.elements.waiting.hidden, false);
  assert.equal(p.elements.open.disabled, true);
  assert.equal(p.elements.clock.textContent, '5:00');
  p.now = 299000;
  p.intervals[1000]();
  assert.equal(p.elements.clock.textContent, '0:01');
  assert.equal(p.elements.open.disabled, true);
  p.now = 300000;
  p.intervals[1000]();
  assert.equal(p.elements.open.disabled, false);
  assert.equal(p.elements.clock.textContent, '0:00');
  assert.deepEqual(p.redirects, []);
  assert.equal(
    p.sent.some(message => message.type === 'access-open'),
    false
  );
  p.click('open');
  assert.equal(p.elements.open.disabled, true);
  assert.deepEqual(p.redirects, []);
  await p.flush();
  assert.deepEqual(p.redirects, ['https://x.com/home']);
  assert.equal(p.elements.active.hidden, false);
  assert.equal(p.elements.heading.textContent, 'X is open.');
  assert.equal(p.elements['access-steps'].hidden, true, 'an active session must not show blocked-only instructions');
});
test('successful unblock shows the refill sweep before navigation; returning does not wait or replay', async () => {
  const p = page({ animate: true });
  await p.flush();
  p.elements.reason.value = 'Reply to Alex about our launch, then leave.';
  p.submit();
  await p.flush();
  p.now = 300000;
  p.click('open');
  await p.flush();
  const notice = p.elements['active-countdown'].children[0];
  assert.equal(notice.children[0].textContent, 'Time refilled');
  assert.equal(p.elements.active.hidden, false);
  assert.equal(p.elements.return.disabled, true);
  assert.equal(
    p.document.activeElement.id,
    'active-title',
    'acknowledged access keeps a focus target while the refill is visible'
  );
  assert.deepEqual(p.redirects, [], 'keep the page visible until the fill sweep finishes');
  p.click('open');
  await p.flush();
  assert.equal(p.sent.filter(message => message.type === 'access-open').length, 1);
  const link = p.document.createElement('a');
  link.focus();
  p.finishFill();
  await p.flush();
  assert.deepEqual(p.redirects, ['https://x.com/home']);
  assert.equal(p.document.activeElement, link, 'finishing the refill must not steal focus again');
  p.click('return');
  await p.flush();
  assert.deepEqual(p.redirects, ['https://x.com/home', 'https://x.com/home']);
  assert.equal(p.elements['active-countdown'].children[0], notice);
});

test('successful unblock navigates immediately when no motion is running', async () => {
  const p = page();
  await p.flush();
  p.elements.reason.value = 'Reply to Alex about our launch, then leave.';
  p.submit();
  await p.flush();
  p.now = 300000;
  p.click('open');
  await p.flush();
  assert.deepEqual(p.redirects, ['https://x.com/home']);
  assert.equal(p.elements['active-countdown'].children[0].children[0].textContent, 'Time refilled');
});

test('gate uses configured duration and displays a paused budget without consuming it', async () => {
  const p = page();
  await p.flush();
  p.access = { sessionMinutes: 12 };
  p.elements.reason.value = 'Reply to Alex about our launch, then leave.';
  p.submit();
  await p.flush();
  assert.equal(p.elements.open.textContent, 'Open X for 12 active minutes');
  p.now = 300000;
  p.click('open');
  await p.flush();
  assert.match(p.elements['active-time'].textContent, /12:00 remaining · paused/);
  p.now = 900000;
  p.intervals[1000]();
  assert.match(p.elements['active-time'].textContent, /12:00 remaining · paused/);
  p.click('return');
  await p.flush();
  assert.equal(p.redirects.length, 2, 'paused access still permits returning to the site');
});

test('gate animates a refill once while continuing to render the authoritative countdown', async () => {
  const p = page();
  await p.flush();
  p.now = 100000;
  p.access = { remainingMs: 300000, refilledAt: 100000 };
  p.intervals[5000]();
  await p.flush();
  const target = p.elements['active-countdown'],
    notice = target.children[0];
  assert.equal(notice.children[0].textContent, 'Time refilled');
  assert.match(p.elements['active-time'].textContent, /5:00 remaining/);
  p.intervals[1000]();
  p.intervals[5000]();
  await p.flush();
  assert.equal(target.children[0], notice);
  p.click('end');
  await p.flush();
  assert.equal(target.children.length, 0);
  assert.equal(p.elements.active.hidden, true);
});

test('instruction step 3 reflects the configured duration and changes after refresh', async () => {
  const p = page();
  await p.flush();
  assert.equal(p.elements['session-step']?.textContent, 'Open a 5-minute session.');
  p.access = { sessionMinutes: 12 };
  p.intervals[5000]();
  await p.flush();
  assert.equal(p.elements['session-step'].textContent, 'Open a 12-minute session.');
  p.access = { sessionMinutes: 1 };
  p.intervals[5000]();
  await p.flush();
  assert.equal(p.elements['session-step'].textContent, 'Open a 1-minute session.');
});

test('turning Limit & track Off releases an already-open gate without waiting or starting a session', async () => {
  const p = page();
  await p.flush();
  p.access = { enabled: false };
  p.intervals[5000]();
  await p.flush();
  assert.deepEqual(p.redirects, ['https://x.com/home']);
  assert.ok(p.sent.every(message => message.type === 'access-status'));
});
test('cancelling resets the gate and clears the intention without opening the site', async () => {
  const p = page();
  await p.flush();
  p.elements.reason.value = 'Reply to Alex about our launch, then leave.';
  p.submit();
  await p.flush();
  p.click('cancel');
  await p.flush();
  assert.equal(p.elements.waiting.hidden, true);
  assert.equal(p.elements.request.hidden, false);
  assert.equal(p.elements.reason.value, '');
  assert.deepEqual(p.redirects, []);
});
test('gate reports failed requests without navigating or claiming access', async () => {
  const p = page();
  await p.flush();
  p.fail = true;
  p.elements.reason.value = 'Reply to Alex about our launch, then leave.';
  p.submit();
  await p.flush();
  assert.equal(p.elements.error.hidden, false);
  assert.equal(p.elements.error.textContent, 'Unable to check access.');
  assert.equal(p.elements.active.hidden, true);
  assert.deepEqual(p.redirects, []);
});
test('gate restores a wait and offers confirmation after a long absence', async () => {
  const p = page();
  await p.flush();
  p.access = { readyAt: 60000 };
  p.now = 30000;
  p.intervals[5000]();
  await p.flush();
  assert.equal(p.elements.clock.textContent, '0:30');
  p.now = 3600000;
  p.intervals[1000]();
  assert.equal(p.elements.request.hidden, true);
  assert.equal(p.elements.waiting.hidden, false);
  assert.equal(p.elements.open.disabled, false);
  assert.deepEqual(p.redirects, []);
});

test('the headline and instructions show the configured wait in minutes', async () => {
  const p = page({ random: 0.2 });
  await p.flush();
  assert.equal(p.elements.heading.textContent, 'Your next idea called. It wants 5 minutes.');
  for (const [minutes, duration] of [
    [2, '2 minutes'],
    [5, '5 minutes'],
    [240, '240 minutes'],
    [1, '1 minute']
  ]) {
    p.access = { waitSeconds: minutes * 60 };
    p.intervals[5000]();
    await p.flush();
    assert.equal(
      p.elements.heading.textContent,
      `Your next idea called. It wants ${minutes === 1 ? 'a minute' : duration}.`
    );
    p.intervals[1000]();
    assert.equal(
      p.elements.heading.textContent,
      `Your next idea called. It wants ${minutes === 1 ? 'a minute' : duration}.`
    );
    assert.equal(p.elements['wait-step'].textContent, `Pause for ${duration}.`);
    assert.equal(p.elements.begin.textContent, `Start the ${minutes}-minute wait`);
    assert.equal(p.elements['reason-requirement'].textContent, `A little clarity, then ${duration} to pause.`);
  }
});

test('configured wait updates instructions and progress scale', async () => {
  const p = page();
  await p.flush();
  p.access = { waitSeconds: 120, readyAt: 120000 };
  p.intervals[5000]();
  await p.flush();
  assert.equal(p.elements['wait-step'].textContent, 'Pause for 2 minutes.');
  assert.equal(p.elements.begin.textContent, 'Start the 2-minute wait');
  assert.equal(p.elements['reason-requirement'].textContent, 'A little clarity, then 2 minutes to pause.');
  assert.equal(p.elements.progress.max, 120);
  assert.equal(p.elements.progress.value, 0);
  p.now = 60000;
  p.intervals[1000]();
  assert.equal(p.elements.progress.value, 60);
  assert.equal(p.elements.open.disabled, true);
});

test('invalid wait durations fall back to the default wait', async () => {
  for (const waitSeconds of [undefined, '120', 0, -60, Infinity, NaN]) {
    const p = page();
    await p.flush();
    p.access = { waitSeconds, readyAt: 300000 };
    p.intervals[5000]();
    await p.flush();
    assert.equal(p.elements['wait-step'].textContent, 'Pause for 5 minutes.', String(waitSeconds));
    assert.equal(p.elements.begin.textContent, 'Start the 5-minute wait');
    assert.equal(p.elements.progress.max, 300);
    assert.equal(p.elements.progress.value, 0);
    assert.equal(p.elements.open.disabled, true);
    p.now = 150000;
    p.intervals[1000]();
    assert.equal(p.elements.progress.value, 150);
    assert.equal(p.elements.open.disabled, true);
    p.now = 300000;
    p.intervals[1000]();
    assert.equal(p.elements.progress.value, 300);
    assert.equal(p.elements.open.disabled, false);
  }
});

test('pending wait progress and instructions survive setting changes and reload with the request duration', async () => {
  for (const [initial, updated] of [
    [1, 5],
    [5, 1]
  ]) {
    const initialDuration = initial === 1 ? '1 minute' : '5 minutes';
    const updatedDuration = updated === 1 ? '1 minute' : '5 minutes';
    let w = worker({ settings: { waitMinutes: initial } });
    const options = { now: w.now, random: 0.2, send: message => w.send(message, gate('x')) };
    const p = page(options);
    await p.flush();
    p.elements.reason.value = 'Reply to Alex about our launch, then leave.';
    p.submit();
    await p.flush();
    w.advance(30000);
    p.now = w.now;
    await w.send({ type: 'access-duration', preference: 'waitMinutes', minutes: updated }, popupSender);
    p.intervals[5000]();
    await p.flush();
    w = worker(structuredClone(w.data), 'chrome', w.now);
    const reloaded = page({ ...options, now: w.now });
    await reloaded.flush();
    for (const current of [p, reloaded]) {
      assert.equal(current.elements.waiting.hidden, false);
      assert.equal(current.elements.progress.max, initial * 60);
      assert.equal(current.elements.progress.value, 30);
      assert.equal(current.elements.clock.textContent, initial === 1 ? '0:30' : '4:30');
      assert.equal(current.elements['wait-step'].textContent, `Pause for ${initialDuration}.`);
      assert.equal(
        current.elements['reason-requirement'].textContent,
        `A little clarity, then ${initialDuration} to pause.`
      );
      assert.equal(
        current.elements.heading.textContent,
        `Your next idea called. It wants ${initial === 1 ? 'a minute' : initial + ' minutes'}.`
      );
      assert.equal(current.elements.open.disabled, true);
    }
    reloaded.click('cancel');
    await reloaded.flush();
    assert.equal(reloaded.elements.begin.textContent, `Start the ${updated}-minute wait`);
    reloaded.elements.reason.value = 'Reply to Alex about our launch, then leave.';
    reloaded.submit();
    await reloaded.flush();
    assert.equal(reloaded.elements.progress.max, updated * 60);
    assert.equal(reloaded.elements.progress.value, 0);
    assert.equal(reloaded.elements['wait-step'].textContent, `Pause for ${updatedDuration}.`);
  }
});

test('1s tick skips DOM renders when blocked page is idle, paused, above goal, or wait is already ready', async () => {
  const p = page({ now: 10000 });
  await p.flush();
  const afterIdleLoad = p.renders;
  for (let i = 0; i < 60; i++) {
    p.now = 10000 + (i + 1) * 1000;
    p.intervals[1000]();
  }
  assert.equal(p.renders, afterIdleLoad, 'idle blocked page must not re-render on 1s ticks');

  p.access = { goalAllowed: true };
  p.intervals[5000]();
  await p.flush();
  const afterGoal = p.renders;
  for (let i = 0; i < 60; i++) {
    p.now = 70000 + (i + 1) * 1000;
    p.intervals[1000]();
  }
  assert.equal(p.renders, afterGoal, 'above-goal page must not re-render on 1s ticks');

  p.access = { goalAllowed: false, remainingMs: 300000, expiresAt: null };
  p.intervals[5000]();
  await p.flush();
  const afterPaused = p.renders;
  for (let i = 0; i < 60; i++) {
    p.now = 130000 + (i + 1) * 1000;
    p.intervals[1000]();
  }
  assert.equal(p.renders, afterPaused, 'paused session must not re-render on 1s ticks');

  p.now = 200000;
  p.access = { remainingMs: 0, readyAt: 202000 };
  p.intervals[5000]();
  await p.flush();
  const afterWaitStart = p.renders;
  p.now = 201000;
  p.intervals[1000]();
  assert.equal(p.renders, afterWaitStart + 1);
  assert.equal(p.elements.clock.textContent, '0:01');
  assert.equal(p.elements.open.disabled, true);
  p.now = 202000;
  p.intervals[1000]();
  assert.equal(p.renders, afterWaitStart + 2, 'final countdown tick renders ready state');
  assert.equal(p.elements.clock.textContent, '0:00');
  assert.equal(p.elements.open.disabled, false);
  const afterReady = p.renders;
  for (let i = 0; i < 60; i++) {
    p.now = 202000 + (i + 1) * 1000;
    p.intervals[1000]();
  }
  assert.equal(p.renders, afterReady, 'completed wait must not keep re-rendering on 1s ticks');
});

test('1s tick skips DOM renders while hidden and resumes cleanly on visibility change', async () => {
  const p = page({ now: 10000 });
  await p.flush();
  p.elements.reason.value = 'Reply to Alex about our launch, then leave.';
  p.submit();
  await p.flush();
  assert.equal(p.elements.clock.textContent, '5:00');

  p.setVisibility(true);
  const whileHidden = p.renders;
  for (let i = 0; i < 60; i++) {
    p.now = 10000 + (i + 1) * 1000;
    p.intervals[1000]();
  }
  assert.equal(p.renders, whileHidden, 'hidden tab must not render during active wait countdown');
  assert.equal(p.elements.clock.textContent, '5:00');

  const sendsBeforeVisible = p.sent.length;
  p.setVisibility(false);
  assert.equal(p.renders, whileHidden + 1, 'becoming visible renders the updated countdown immediately');
  assert.equal(p.elements.clock.textContent, '4:00');
  await p.flush();
  assert.equal(p.sent.length, sendsBeforeVisible + 1, 'becoming visible also refreshes access status');

  const afterVisibleRefresh = p.renders;
  p.now = 71000;
  p.intervals[1000]();
  assert.equal(p.renders, afterVisibleRefresh + 1, '1s ticks resume rendering once visible');
  assert.equal(p.elements.clock.textContent, '3:59');

  p.setVisibility(true);
  const beforeExpiryHidden = p.renders;
  p.now = 320000;
  p.intervals[1000]();
  assert.equal(p.renders, beforeExpiryHidden);
  p.setVisibility(false);
  assert.equal(p.elements.clock.textContent, '0:00');
  assert.equal(p.elements.open.disabled, false);
  await p.flush();
  const afterExpiredReturn = p.renders;
  p.now = 321000;
  p.intervals[1000]();
  assert.equal(p.renders, afterExpiredReturn, 'ticks stay idle after returning to an already-ready wait');
});

test('active running session renders on 1s ticks while visible, skips when hidden, and stops at expiry', async () => {
  const p = page({ now: 10000 });
  await p.flush();
  p.access = { remainingMs: 60000, expiresAt: 70000 };
  p.intervals[5000]();
  await p.flush();
  assert.match(p.elements['active-time'].textContent, /1:00 remaining\./);

  const afterStart = p.renders;
  p.now = 11000;
  p.intervals[1000]();
  assert.equal(p.renders, afterStart + 1);
  assert.match(p.elements['active-time'].textContent, /0:59 remaining\./);

  p.setVisibility(true);
  const whileHidden = p.renders;
  p.now = 40000;
  p.intervals[1000]();
  assert.equal(p.renders, whileHidden, 'hidden tab must not render during active session countdown');

  p.setVisibility(false);
  assert.match(p.elements['active-time'].textContent, /0:30 remaining\./);
  await p.flush();

  const beforeExpiry = p.renders;
  p.now = 70000;
  p.intervals[1000]();
  assert.equal(p.renders, beforeExpiry + 1, 'final tick renders 0:00 remaining');
  assert.match(p.elements['active-time'].textContent, /0:00 remaining\./);

  const afterExpiry = p.renders;
  for (let i = 0; i < 10; i++) {
    p.now = 70000 + (i + 1) * 1000;
    p.intervals[1000]();
  }
  assert.equal(p.renders, afterExpiry, 'expired session stops rendering until refreshed');
});

test('intention character counter matches iOS copy, counts trimmed text, flags over-limit, and resets on cancel or end', async () => {
  const p = page();
  await p.flush();
  const { reason } = p.elements;
  const count = p.elements['reason-count'];
  assert.equal(count.textContent, '0/280 characters · minimum 20');
  assert.equal(count.attributes['data-over-limit'], 'false');

  reason.value = '   short   ';
  reason.events.input();
  assert.equal(count.textContent, '5/280 characters · minimum 20');
  assert.equal(count.attributes['data-over-limit'], 'false');

  const valid = 'Reply to Alex about our launch, then leave.';
  reason.value = valid;
  reason.events.input();
  assert.equal(count.textContent, `${valid.length}/280 characters · minimum 20`);
  assert.equal(count.attributes['data-over-limit'], 'false');

  reason.value = 'a'.repeat(281);
  reason.events.input();
  assert.equal(count.textContent, '281/280 characters · minimum 20');
  assert.equal(count.attributes['data-over-limit'], 'true');

  reason.value = ' '.repeat(10) + 'a'.repeat(275);
  reason.events.input();
  assert.equal(count.textContent, '275/280 characters · minimum 20');
  assert.equal(count.attributes['data-over-limit'], 'true');

  reason.value = valid;
  reason.events.input();
  assert.equal(count.textContent, `${valid.length}/280 characters · minimum 20`);
  assert.equal(count.attributes['data-over-limit'], 'false');

  p.submit();
  await p.flush();
  p.click('cancel');
  await p.flush();
  assert.equal(reason.value, '');
  assert.equal(count.textContent, '0/280 characters · minimum 20');
  assert.equal(count.attributes['data-over-limit'], 'false');

  p.access = { remainingMs: 60000 };
  p.intervals[5000]();
  await p.flush();
  reason.value = valid;
  reason.events.input();
  assert.equal(count.textContent, `${valid.length}/280 characters · minimum 20`);
  p.click('end');
  await p.flush();
  assert.equal(reason.value, '');
  assert.equal(count.textContent, '0/280 characters · minimum 20');
  assert.equal(count.attributes['data-over-limit'], 'false');
});
