'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const C = require('../../core/core.js');
const integrations = require('../../sites/index.js');
const { tracker } = require('./content-harness.js');

function countedIntegration(onMode, modeOverride) {
  const integration = integrations.get('x');
  return {
    ...integration,
    create(context) {
      const adapter = integration.create(context);
      return {
        ...adapter,
        mode() {
          onMode();
          return modeOverride ? modeOverride(adapter) : adapter.mode();
        }
      };
    }
  };
}

for (const inactive of ['hidden', 'pagehide'])
  test(`mutation observer disconnects while ${inactive} and reconnects on return`, async () => {
    let calls = 0;
    const timers = [];
    const t = await tracker('chrome', {
      integration: countedIntegration(() => {
        calls++;
      }),
      scheduleTimeout(fn) {
        timers.push(fn);
      }
    });
    const [observer] = t.observers;
    assert.equal(observer.target, t.document.documentElement);
    assert.equal(observer.observeCalls, 1);
    const batches = () => {
      let callbacks = 0;
      for (let i = 0; i < 10; i++) {
        callbacks += t.mutate([]);
        while (timers.length) timers.shift()();
      }
      return callbacks;
    };
    if (inactive === 'hidden') t.visible(false);
    else t.event('pagehide', { persisted: true });
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(observer.target, null, 'observer must disconnect while inactive');
    assert.equal(observer.disconnectCalls, 1);
    calls = 0;
    assert.equal(batches(), 0, 'disconnected observer must not receive mutation callbacks');
    assert.equal(calls, 0, 'inactive mutations must not classify');
    if (inactive === 'hidden') t.visible(true);
    else t.event('pageshow', { persisted: true });
    assert.equal(observer.target, t.document.documentElement, 'observer must reconnect on return');
    assert.equal(observer.observeCalls, 2);
    assert.ok(calls > 0, 'return boundary must reclassify');
    await new Promise(resolve => setImmediate(resolve));
    calls = 0;
    assert.equal(batches(), 10, 'reconnected observer must receive visible mutation callbacks');
    assert.equal(calls, 10, 'visible mutation batches must still classify');
  });

test('disabled tracker never connects MutationObserver and connects cleanly when enabled', async () => {
  let calls = 0;
  const timers = [];
  const t = await tracker('chrome', {
    integration: countedIntegration(() => {
      calls++;
    }),
    snapshot: { day: {}, settings: { ...C.DEFAULT_SETTINGS, trackedSites: [] } },
    scheduleTimeout(fn) {
      timers.push(fn);
    }
  });
  const [observer] = t.observers;
  assert.equal(observer.target, null, 'disabled tracker must not observe DOM mutations');
  assert.equal(observer.observeCalls, 0);
  for (let i = 0; i < 10; i++) {
    assert.equal(t.mutate([]), 0);
    while (timers.length) timers.shift()();
  }
  assert.equal(calls, 0);

  t.setSnapshot({ day: {}, settings: { ...C.DEFAULT_SETTINGS, trackedSites: ['x'] } });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(observer.target, t.document.documentElement, 'enabling tracker must connect observer');
  assert.equal(observer.observeCalls, 1);
  calls = 0;
  assert.equal(t.mutate([]), 1);
  while (timers.length) timers.shift()();
  assert.equal(calls, 1);
});

test('disabling disconnects MutationObserver and stays disconnected across visibility and hidden re-enable', async () => {
  let calls = 0;
  const timers = [];
  const t = await tracker('chrome', {
    integration: countedIntegration(() => {
      calls++;
    }),
    scheduleTimeout(fn) {
      timers.push(fn);
    }
  });
  const [observer] = t.observers;
  assert.equal(observer.target, t.document.documentElement);
  assert.equal(observer.observeCalls, 1);

  t.setSnapshot({ day: {}, settings: { ...C.DEFAULT_SETTINGS, trackedSites: [] } });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(observer.target, null, 'disabling tracker must disconnect observer');
  assert.equal(observer.disconnectCalls, 1);
  assert.equal(t.mutate([]), 0);

  t.visible(false);
  t.visible(true);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(observer.target, null, 'visibility changes while disabled must not reconnect observer');
  assert.equal(observer.observeCalls, 1);

  t.visible(false);
  t.setSnapshot({ day: {}, settings: { ...C.DEFAULT_SETTINGS, trackedSites: ['x'] } });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(observer.target, null, 're-enabling while hidden must keep observer disconnected');
  assert.equal(observer.observeCalls, 1);
  assert.equal(t.mutate([]), 0);

  calls = 0;
  t.visible(true);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(observer.target, t.document.documentElement, 'becoming visible once enabled must reconnect observer');
  assert.equal(observer.observeCalls, 2);
  assert.ok(calls > 0);

  t.event('focusin', {});
  await t.tick();
  t.notify();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(observer.observeCalls, 2, 'repeated refreshes while observing must not call observe again');
});

test('pending mutation refresh timer is cancelled on disconnect', async () => {
  let calls = 0;
  const timers = [];
  const t = await tracker('chrome', {
    integration: countedIntegration(() => {
      calls++;
    }),
    scheduleTimeout(fn) {
      timers.push(fn);
    }
  });
  assert.equal(t.mutate([]), 1);
  assert.equal(timers.length, 1);
  t.visible(false);
  calls = 0;
  while (timers.length) timers.shift()();
  assert.equal(calls, 0, 'cancelled refresh timer must not classify after disconnect');
});

test('update preparation, broken adapter, and reinjection disconnect MutationObserver cleanly', async () => {
  let failMode = false;
  const t = await tracker('chrome', {
    integration: countedIntegration(
      () => {},
      adapter => {
        if (failMode) throw new Error('boom');
        return adapter.mode();
      }
    )
  });
  const [first] = t.observers;
  assert.equal(first.target, t.document.documentElement);

  assert.equal((await t.command({ type: 'prepare-update', force: true })).ready, true);
  assert.equal(first.target, null, 'prepare-update must disconnect observer');
  assert.equal(t.mutate([]), 0);

  await t.command({ type: 'resume-update' });
  assert.equal(first.target, t.document.documentElement, 'resume-update must reconnect observer');
  assert.equal(t.mutate([]), 1);

  failMode = true;
  t.event('focusin', {});
  assert.equal(first.target, null, 'failed adapter must disconnect observer');
  assert.equal(t.mutate([]), 0);

  failMode = false;
  await t.reinject();
  assert.equal(t.observers.length, 2);
  assert.equal(first.target, null, 'stopped observer must remain disconnected');
  assert.equal(t.observers[1].target, t.document.documentElement, 'reinjected tracker must connect its observer');
  assert.equal(t.mutate([]), 1);
});
