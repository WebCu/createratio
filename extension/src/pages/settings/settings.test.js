'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { page, Core } = require('../../tests/ui-harness.js');
test('Settings displays the installed version even with no activity or a failed snapshot', async () => {
  const p = page('settings', {});
  await p.ready();
  assert.equal(p.nodes['extension-version']?.textContent, 'v1.2.3');
  p.state.rejections.set('snapshot', new Error('Worker disconnected.'));
  p.refresh();
  await p.ready();
  assert.equal(p.nodes.error.textContent, 'Worker disconnected.');
  assert.equal(p.nodes['extension-version'].textContent, 'v1.2.3');
});
for (const kind of ['ratio', 'websites']) {
  test(`settings ${kind} CSV rejection survives a reset refresh that finishes later`, async () => {
    const p = page('settings');
    await p.ready();
    const releaseExport = p.holdMessage('history');
    const exporting = p.nodes['export-' + kind].fire('click');
    await p.ready();
    const releaseRefresh = p.holdMessage('snapshot');
    p.change({ _historyReset: { oldValue: false, newValue: true } });
    await p.ready();
    releaseExport();
    await exporting;
    releaseRefresh();
    await p.ready();
    assert.equal(p.blobs.length, 0);
    assert.equal(p.nodes.error.textContent, 'History changed while loading. Please try again.');
    assert.equal(p.nodes.error.hidden, false);
  });
  test(`settings ${kind} CSV survives receipt-window rollover`, async () => {
    const p = page('settings');
    await p.ready();
    const button = p.nodes['export-' + kind];
    const release = p.holdMessage('history');
    const exporting = button.fire('click');
    await p.ready();
    p.change({ _historyGeneration: { oldValue: 'before', newValue: 'after' }, _receipts: { newValue: [] } });
    await p.ready();
    release();
    await exporting;
    assert.equal(p.blobs.length, 1);
    assert.equal(p.nodes.error.hidden, true);
  });
  test(`settings ${kind} CSV rejects pre-reset replies and retries with empty history`, async () => {
    const today = Core.localDate();
    const data = { [today]: { x: { createSec: 180 } }, _websiteTime: { [today]: { 'cleared.test': 180 } } };
    const p = page('settings', data);
    await p.ready();
    const button = p.nodes['export-' + kind];
    p.state.replies.set('history', {
      ok: true,
      days: structuredClone(kind === 'ratio' ? { [today]: data[today] } : data._websiteTime)
    });
    const release = p.holdMessage('history');
    const exporting = button.fire('click');
    await p.ready();
    delete data[today];
    data._websiteTime = {};
    p.change({ _historyReset: { oldValue: false, newValue: true } });
    await p.ready();
    release();
    await exporting;
    assert.equal(p.blobs.length, 0, 'cleared history never becomes a CSV');
    assert.deepEqual(p.state.downloads, []);
    assert.equal(p.nodes.error.textContent, 'History changed while loading. Please try again.');
    p.state.replies.delete('history');
    await button.fire('click');
    assert.equal(p.blobs.length, 1);
    assert.equal((await p.blobs[0].text()).trim().split('\n').length, 1);
    assert.equal(button.disabled, false);
    assert.equal(p.nodes.error.hidden, true);
  });
}
const settingsPage = (data, enabled) => page('settings', data, enabled);
function controls(p, site = '') {
  const suffix = site ? 'site-' + site : 'default';
  return {
    custom: p.nodes['customMinutes-' + suffix],
    editor: p.nodes['custom-duration-' + suffix],
    apply: p.nodes['custom-save-' + suffix],
    cancel: p.nodes['custom-cancel-' + suffix],
    access: p.nodes['accessMinutes-' + suffix],
    source: p.nodes['accessMinutes-source-' + suffix]?.textContent,
    tracking: p.nodes['track-' + site],
    reset: p.nodes['access-reset-' + site]
  };
}
function value(p, site = '') {
  const c = controls(p, site);
  const minutes =
    c.access.value === 'default' ? Number(c.access.children[0].textContent.match(/\d+/)[0]) : Number(c.access.value);
  return [minutes, c.source];
}

test('storage changes during a refresh coalesce into one fresh snapshot and preserve duration drafts', async () => {
  const p = settingsPage();
  await p.ready();
  const c = controls(p);
  c.access.value = 'custom';
  await c.access.fire('change');
  c.custom.value = '23';
  const stale = {
    ok: true,
    date: Core.localDate(),
    day: {},
    access: {},
    settings: p.settings,
    websiteTimeEnabled: false
  };
  const release = p.holdMessage('snapshot');
  p.refresh();
  p.setSettings({ ...p.settings, intentionHistoryEnabled: true });
  for (let count = 0; count < 20; count++) p.change();
  const before = p.messages.length;
  p.state.replies.set('snapshot', stale);
  release();
  queueMicrotask(() => p.state.replies.delete('snapshot'));
  await p.ready();
  assert.equal(p.nodes['intention-history-enabled'].checked, true);
  assert.equal(p.messages.length, before + 1);
  assert.equal(c.custom.value, '23');
  assert.equal(c.editor.hidden, false);
});
test('a refresh without overlapping changes does not request another snapshot', async () => {
  const p = settingsPage();
  await p.ready();
  const before = p.messages.length;
  p.refresh();
  await p.ready();
  await p.ready();
  assert.equal(p.messages.length, before + 1);
});
test('a pending storage refresh still renders after the in-flight snapshot fails', async () => {
  const p = settingsPage();
  await p.ready();
  const release = p.holdMessage('snapshot');
  p.refresh();
  p.setSettings({ ...p.settings, intentionHistoryEnabled: true });
  p.change();
  const before = p.messages.length;
  p.state.replies.set('snapshot', { ok: false, error: 'Snapshot failed.' });
  release();
  queueMicrotask(() => p.state.replies.delete('snapshot'));
  await p.ready();
  assert.equal(p.nodes['intention-history-enabled'].checked, true);
  assert.equal(p.messages.length, before + 1);
  assert.equal(p.nodes['intention-history-enabled'].disabled, false);
});
test('an ordinary storage update renders the saved intention preference', async () => {
  const p = settingsPage();
  await p.ready();
  p.setSettings({ ...p.settings, intentionHistoryEnabled: true });
  p.change();
  await p.ready();
  assert.equal(p.nodes['intention-history-enabled'].checked, true);
});

test('a non-boolean intention preference in a snapshot renders unchecked', async () => {
  for (const intentionHistoryEnabled of ['true', 1, {}]) {
    const p = settingsPage();
    await p.ready();
    p.state.replies.set('snapshot', {
      ok: true,
      date: Core.localDate(),
      day: {},
      access: {},
      settings: { ...p.settings, intentionHistoryEnabled },
      websiteTimeEnabled: false
    });
    p.refresh();
    await p.ready();
    await p.ready();
    assert.equal(p.nodes['intention-history-enabled'].checked, false, JSON.stringify(intentionHistoryEnabled));
  }
});

test('save confirmations fade after four seconds and polling does not extend their lifetime', async () => {
  const p = settingsPage();
  await p.ready();
  p.toggle('x', false);
  await p.ready();
  assert.match(p.nodes['save-status'].textContent, /Limit & track is off/);
  assert.equal(p.timeouts.size, 1, 'a confirmation owns one dismissal timer');
  const [dismissal, timer] = [...p.timeouts][0];
  assert.equal(timer.ms, 4000);
  p.refresh();
  await p.ready();
  assert.equal(p.timeouts.has(dismissal), true, 'background refresh does not restart the timer');
  p.runTimeout(dismissal);
  assert.equal(p.nodes['save-status'].hasAttribute('data-leaving'), true);
  assert.match(p.nodes['save-status'].textContent, /Limit & track is off/, 'keep text during the fade');
  const [cleanup, fade] = [...p.timeouts][0];
  assert.equal(fade.ms, 180);
  p.runTimeout(cleanup);
  assert.equal(p.nodes['save-status'].textContent, '');
  assert.equal(p.nodes['save-status'].hasAttribute('data-leaving'), false);
  assert.equal(p.timeouts.size, 0);
});
test('repeated confirmations replace pending dismissal and fade cleanup without accumulating timers', async () => {
  const p = settingsPage();
  await p.ready();
  for (let count = 0; count < 30; count++) {
    p.toggle('x', false);
    await p.ready();
    assert.equal(p.timeouts.size, 1);
    const [dismissal] = p.timeouts.keys();
    p.runTimeout(dismissal);
    const [cleanup] = p.timeouts.keys();
    p.toggle('x', true);
    await p.ready();
    assert.equal(p.timeouts.has(cleanup), false, 'an old fade cannot erase a new confirmation');
    assert.equal(p.timeouts.size, 1);
    assert.equal(p.nodes['save-status'].hasAttribute('data-leaving'), false);
    assert.match(p.nodes['save-status'].textContent, /Limit & track is on/);
  }
});
test('save errors cancel an outgoing confirmation and remain visible until a successful retry', async () => {
  const p = settingsPage();
  await p.ready();
  p.toggle('x', false);
  await p.ready();
  assert.equal(p.timeouts.size, 1);
  p.runTimeout([...p.timeouts.keys()][0]);
  p.fail = true;
  p.toggle('x', true);
  await p.ready();
  assert.equal(p.nodes['save-status'].textContent, '');
  assert.equal(p.nodes.error.hidden, false);
  assert.equal(p.nodes.error.textContent, 'Could not save.');
  assert.equal(p.timeouts.size, 0, 'errors must not auto-dismiss');
  p.refresh();
  await p.ready();
  assert.equal(p.nodes.error.hidden, false);
  p.fail = false;
  p.toggle('x', true);
  await p.ready();
  assert.equal(p.nodes.error.hidden, true);
  assert.match(p.nodes['save-status'].textContent, /Limit & track is on/);
  assert.equal(p.timeouts.size, 1);
});
test('opening a custom duration clears the previous confirmation and releases its timer', async () => {
  const p = settingsPage();
  await p.ready();
  p.toggle('x', false);
  await p.ready();
  const access = controls(p);
  access.access.value = 'custom';
  await access.access.fire('change');
  assert.equal(p.nodes['save-status'].textContent, '');
  assert.equal(p.timeouts.size, 0);
  assert.equal(access.editor.hidden, false);
  assert.equal(p.document.activeElement, access.custom);
});
test('malformed saves restore persisted controls without claiming success or notifying trackers', async () => {
  const p = settingsPage();
  await p.ready();
  p.state.replies.set('tracking', { ok: true, settings: null });
  p.toggle('x', false);
  await p.ready();
  assert.equal(controls(p, 'x').tracking.checked, true);
  assert.equal(p.nodes.error.textContent, 'Unable to save settings.');
  assert.equal(p.nodes['save-status'].textContent, '');
  assert.deepEqual(p.notifications, []);
  p.state.replies.set('access-duration', { ok: true });
  controls(p).access.value = '12';
  await controls(p).access.fire('change');
  assert.equal(controls(p).access.value, 5);
  assert.equal(p.nodes.error.textContent, 'Unable to save settings.');
  p.state.replies.set('website-time-setting', { ok: true, enabled: 'true' });
  p.nodes['website-time-enabled'].checked = true;
  await p.nodes['website-time-enabled'].fire('change');
  await p.ready();
  assert.equal(p.nodes['website-time-enabled'].checked, false);
  assert.equal(p.nodes['website-time-enabled'].disabled, false);
  assert.equal(p.nodes.error.textContent, 'Unable to change website time.');
  assert.equal(p.nodes['save-status'].textContent, '');
});
test('duration menus preserve inheritance and expose custom minutes only on request', async () => {
  const p = settingsPage();
  await p.ready();
  const x = controls(p, 'x');
  assert.equal(x.access.value, 'default');
  assert.equal(x.editor.hidden, true);
  assert.deepEqual(
    x.access.children.filter(option => !option.hidden).map(option => option.textContent),
    ['Default · 5 min', '5 min', '10 min', '15 min', '30 min', '45 min', '60 min', 'Custom…']
  );
  const before = p.messages.length;
  x.access.value = 'custom';
  await x.access.fire('change');
  assert.equal(x.editor.hidden, false);
  assert.equal(p.document.activeElement, x.custom);
  assert.equal(p.messages.length, before, 'opening custom time does not save a preference');
  x.custom.value = '17';
  p.refresh();
  await p.ready();
  assert.equal(x.custom.value, '17', 'polling preserves the custom draft');
  await x.editor.fire('submit', { preventDefault() {} });
  await p.ready();
  assert.equal(p.settings.siteOverrides.x.accessMinutes, 17);
  assert.equal(x.editor.hidden, true);
  assert.equal(p.document.activeElement, x.access);
  assert.deepEqual(value(p, 'x'), [17, 'Custom']);
  assert.ok(
    x.access.children.some(option => option.value === '17' && option.textContent === '17 min' && !option.hidden)
  );
  const size = x.access.children.length;
  for (let count = 0; count < 40; count++) {
    p.refresh();
    await p.ready();
  }
  assert.equal(x.access.children.length, size, 'refresh reuses a bounded set of options');
  x.access.value = 'default';
  await x.access.fire('change');
  await p.ready();
  assert.deepEqual(value(p, 'x'), [5, 'From Default']);
  assert.equal(Object.hasOwn(p.settings.siteOverrides?.x || {}, 'accessMinutes'), false);
});
test('custom durations cancel, validate the full range and recover failed saves without losing the draft', async () => {
  const p = settingsPage();
  await p.ready();
  const c = controls(p);
  c.access.value = 'custom';
  await c.access.fire('change');
  c.custom.value = '23';
  await c.cancel.fire('click');
  assert.equal(c.editor.hidden, true);
  assert.equal(p.document.activeElement, c.access);
  assert.equal(
    p.messages.some(message => message.type === 'access-duration'),
    false
  );
  c.access.value = 'custom';
  await c.access.fire('change');
  const count = p.messages.length;
  for (const invalid of ['', '0', '241', '1.5']) {
    c.custom.value = invalid;
    await c.editor.fire('submit', { preventDefault() {} });
    assert.equal(p.messages.length, count);
    assert.equal(c.editor.hidden, false);
    assert.match(p.nodes.error.textContent, /whole number/);
  }
  p.fail = true;
  c.custom.value = '240';
  await c.editor.fire('submit', { preventDefault() {} });
  assert.equal(c.editor.hidden, false);
  assert.equal(c.custom.value, '240');
  assert.equal(p.settings.accessMinutes, 5);
  assert.equal(p.nodes.error.textContent, 'Could not save.');
  p.fail = false;
  await c.editor.fire('submit', { preventDefault() {} });
  assert.equal(p.settings.accessMinutes, 240);
  assert.equal(c.editor.hidden, true);
  c.access.value = 'custom';
  await c.access.fire('change');
  c.custom.value = '1';
  await c.editor.fire('submit', { preventDefault() {} });
  assert.equal(p.settings.accessMinutes, 1);
  assert.equal(c.editor.hidden, true);
});
test('slow scrolling defaults on, saves independently and restores failed or malformed changes', async () => {
  const p = settingsPage();
  await p.ready();
  const input = p.nodes['scroll-friction-enabled'];
  assert.equal(input.checked, true);
  assert.equal(input.disabled, false);
  assert.equal(p.nodes['scroll-friction-strength'].value, 50);
  assert.equal(p.nodes['scroll-friction-strength'].disabled, false);
  input.checked = false;
  const saving = input.fire('change');
  assert.equal(input.disabled, false);
  await input.fire('change');
  await saving;
  assert.equal(p.messages.filter(message => message.type === 'scroll-friction-setting').length, 1);
  assert.equal(input.checked, false);
  assert.equal(input.disabled, false);
  assert.equal(p.state.requested, 0);
  assert.deepEqual(p.notifications, []);
  assert.deepEqual(
    p.settings.trackedSites,
    Core.SITES.map(site => site.id)
  );
  assert.equal(p.data[Core.localDate()].x.consumeSec, 60);
  p.fail = true;
  input.checked = true;
  await input.fire('change');
  assert.equal(input.checked, false);
  assert.equal(input.disabled, false);
  assert.equal(p.nodes.error.textContent, 'Could not save.');
  p.fail = false;
  p.state.replies.set('scroll-friction-setting', { ok: true });
  input.checked = true;
  await input.fire('change');
  assert.equal(input.checked, false);
  assert.equal(p.nodes['save-status'].textContent, '');
  assert.equal(p.nodes.error.textContent, 'Unable to save slow scrolling.');
  p.state.replies.delete('scroll-friction-setting');
  input.checked = true;
  await input.fire('change');
  assert.equal(input.checked, true);
  assert.equal(input.disabled, false);
  p.setSettings({ ...Core.DEFAULT_SETTINGS, scrollFrictionEnabled: false });
  p.change();
  await p.ready();
  assert.equal(input.checked, false);
});
test('saved zero resistance shows Off and enabling starts with a positive strength', async () => {
  const p = settingsPage({ settings: { scrollFrictionEnabled: true, scrollFrictionStrength: 0 } });
  await p.ready();
  const input = p.nodes['scroll-friction-enabled'],
    slider = p.nodes['scroll-friction-strength'];
  assert.equal(input.checked, false);
  assert.equal(slider.disabled, true);
  assert.equal(slider.value, 50);
  input.checked = true;
  await input.fire('change');
  assert.equal(input.checked, true);
  assert.equal(slider.disabled, false);
  assert.deepEqual(
    p.messages.filter(message => message.type === 'scroll-friction-setting'),
    [{ type: 'scroll-friction-setting', enabled: true, strength: 50 }]
  );
});
test('resistance previews locally during a drag and commits once without losing the draft to refresh', async () => {
  const p = settingsPage({ settings: { scrollFrictionEnabled: true } });
  await p.ready();
  const slider = p.nodes['scroll-friction-strength'];
  assert.equal(slider.value, 50);
  assert.equal(slider.disabled, false);
  assert.equal(slider.min, '50');
  assert.equal(slider.max, '95');
  assert.equal(slider.step, '5');
  slider.focus();
  const before = p.messages.length;
  for (let i = 0; i < 100; i++) {
    slider.value = String(50 + (i % 10) * 5);
    await slider.fire('input');
  }
  slider.value = '80';
  await slider.fire('input');
  assert.equal(p.messages.length, before, 'input previews do not send messages');
  assert.equal(p.nodes['scroll-friction-value'].textContent, '80%');
  assert.match(slider.attributes['aria-valuetext'], /80% resistance, 20%/);
  assert.match(p.nodes['scroll-friction-effect'].textContent, /20%/);
  p.setSettings({ ...Core.DEFAULT_SETTINGS, scrollFrictionEnabled: true, scrollFrictionStrength: 60 });
  p.change();
  await p.ready();
  assert.equal(slider.value, '80');
  assert.equal(p.document.activeElement, slider);
  await slider.fire('change');
  assert.deepEqual(
    p.messages.filter(message => message.type === 'scroll-friction-setting'),
    [{ type: 'scroll-friction-setting', enabled: true, strength: 80 }]
  );
  assert.equal(slider.value, 80);
  assert.equal(p.settings.scrollFrictionStrength, 80);
  assert.equal(p.document.activeElement, slider);
  p.nodes['scroll-friction-enabled'].checked = false;
  await p.nodes['scroll-friction-enabled'].fire('change');
  assert.equal(slider.disabled, true);
  assert.equal(slider.value, 80);
  p.nodes['scroll-friction-enabled'].checked = true;
  await p.nodes['scroll-friction-enabled'].fire('change');
  assert.equal(slider.disabled, false);
  assert.equal(slider.value, 80);
});
test('resistance keeps at most one in-flight save and one latest choice while controls stay responsive', async () => {
  const p = settingsPage({ settings: { scrollFrictionEnabled: true } });
  await p.ready();
  const slider = p.nodes['scroll-friction-strength'];
  slider.focus();
  const release = p.holdMessage('scroll-friction-setting');
  slider.value = '75';
  await slider.fire('input');
  const first = slider.fire('change');
  assert.equal(slider.disabled, false);
  assert.equal(p.document.activeElement, slider);
  for (let i = 0; i < 100; i++) {
    slider.value = String(50 + (i % 10) * 5);
    await slider.fire('input');
    await slider.fire('change');
  }
  slider.value = '95';
  await slider.fire('input');
  await slider.fire('change');
  assert.equal(slider.style['--scroll-fill'], '100%');
  assert.equal(p.messages.filter(message => message.type === 'scroll-friction-setting').length, 1);
  assert.equal(p.nodes['scroll-friction-value'].textContent, '95%');
  release();
  await first;
  assert.deepEqual(
    p.messages.filter(message => message.type === 'scroll-friction-setting').map(message => message.strength),
    [75, 95]
  );
  assert.equal(p.settings.scrollFrictionStrength, 95);
  assert.equal(slider.value, 95);
  assert.equal(p.document.activeElement, slider);
  assert.deepEqual(p.notifications, []);
});
test('failed resistance saves roll back to the confirmed value and malformed successes do not claim a save', async () => {
  const p = settingsPage({ settings: { scrollFrictionEnabled: true, scrollFrictionStrength: 75 } });
  await p.ready();
  const slider = p.nodes['scroll-friction-strength'];
  slider.focus();
  p.fail = true;
  slider.value = '90';
  await slider.fire('input');
  await slider.fire('change');
  assert.equal(slider.value, 75);
  assert.match(p.nodes['scroll-friction-effect'].textContent, /25%/);
  assert.equal(p.nodes.error.textContent, 'Could not save.');
  assert.equal(slider.disabled, false);
  assert.equal(p.document.activeElement, slider);
  p.fail = false;
  const original = p.messages.length;
  for (const value of ['0', '5', '25', '45', '77', '99']) {
    slider.value = value;
    await slider.fire('change');
    assert.equal(p.messages.length, original);
    assert.equal(slider.value, 75);
  }
  p.state.replies.set('scroll-friction-setting', { ok: true });
  slider.value = '60';
  await slider.fire('input');
  await slider.fire('change');
  assert.equal(slider.value, 75);
  assert.equal(p.nodes['save-status'].textContent, '');
  assert.equal(p.nodes.error.textContent, 'Unable to save slow scrolling.');
  p.state.replies.delete('scroll-friction-setting');
  slider.value = '50';
  await slider.fire('input');
  await slider.fire('change');
  assert.equal(p.settings.scrollFrictionStrength, 50);
  assert.match(p.nodes['scroll-friction-effect'].textContent, /50%/);
  assert.equal(slider.style['--scroll-fill'], '0%');
});
test('Settings slow-scrolling choice reaches the real worker, survives restart and changes live tracker behavior', async () => {
  const { activeWorker, worker } = require('../../tests/background-harness.js');
  const { tracker } = require('../../tests/content-harness.js');
  const sender = { id: 'test-extension', url: 'chrome-extension://test-extension/settings.html', frameId: 0 };
  async function until(check) {
    for (let n = 0; n < 200 && !check(); n++) await new Promise(resolve => setImmediate(resolve));
    assert.ok(check(), 'browser messages finish before assertions');
  }
  const w = activeWorker();
  const p = page('settings', w.data, false, { forward: message => w.send(message, sender) });
  await until(() => !!p.nodes['track-x']);
  let replies = 0;
  const t = await tracker('chrome', {
    async forward(message) {
      const result = await w.send(message);
      replies++;
      return result;
    }
  });
  await until(() => replies > 0 && t.listenerCount('wheel') === 2);
  assert.equal(p.nodes['scroll-friction-enabled'].checked, true);
  assert.equal(t.wheel(200).defaultPrevented, true);
  assert.equal(t.document.scrollingElement.scrollTop, 1100);
  p.nodes['scroll-friction-strength'].value = '75';
  const beforeRefresh = replies;
  await p.nodes['scroll-friction-strength'].fire('change');
  t.notify();
  await t.tick();
  await until(() => replies > beforeRefresh);
  assert.equal(w.data.settings.scrollFrictionStrength, 75);
  assert.equal(t.wheel(200).defaultPrevented, true);
  assert.equal(t.document.scrollingElement.scrollTop, 1150);
  p.nodes['scroll-friction-enabled'].checked = false;
  await p.nodes['scroll-friction-enabled'].fire('change');
  t.notify();
  await t.tick();
  await until(() => t.listenerCount('wheel') === 1);
  assert.equal(t.wheel(200).defaultPrevented, false);
  const restarted = worker(w.data, 'chrome', w.now);
  const restored = (await restarted.send({ type: 'snapshot' })).settings;
  assert.equal(restored.scrollFrictionEnabled, false);
  assert.equal(restored.scrollFrictionStrength, 75);
});
test('intention history defaults off, toggles independently, and recovers failed saves', async () => {
  const p = settingsPage({ _intentions: [{ site: 'x', reason: 'A saved intention', requestedAt: 1 }] });
  await p.ready();
  const input = p.nodes['intention-history-enabled'];
  assert.equal(input.checked, false);
  assert.equal(input.disabled, false);
  input.checked = true;
  const pending = input.fire('change');
  assert.equal(input.disabled, true);
  await pending;
  await p.ready();
  assert.deepEqual(
    p.messages.find(m => m.type === 'access-history-setting'),
    { type: 'access-history-setting', enabled: true }
  );
  assert.equal(input.checked, true);
  assert.equal(p.data._intentions.length, 1);
  p.fail = true;
  input.checked = false;
  await input.fire('change');
  await p.ready();
  assert.equal(input.checked, true);
  assert.equal(input.disabled, false);
  assert.equal(p.nodes.error.textContent, 'Could not save.');
  p.fail = false;
  input.checked = false;
  await input.fire('change');
  await p.ready();
  assert.equal(input.checked, false);
  assert.equal(p.data._intentions.length, 1);
});
test('goal-based access defaults off, saves both ways and restores failed changes', async () => {
  const p = settingsPage();
  await p.ready();
  const input = p.nodes['allow-above-goal'];
  assert.equal(input.checked, false);
  assert.equal(input.disabled, false);
  input.checked = true;
  const saving = input.fire('change');
  assert.equal(input.disabled, true);
  await saving;
  await p.ready();
  assert.deepEqual(
    p.messages.find(m => m.type === 'access-goal-setting'),
    { type: 'access-goal-setting', enabled: true }
  );
  assert.equal(input.checked, true);
  assert.equal(input.disabled, false);
  assert.equal(p.state.requested, 0);
  assert.deepEqual(p.notifications, []);
  p.fail = true;
  input.checked = false;
  await input.fire('change');
  await p.ready();
  assert.equal(input.checked, true);
  assert.equal(input.disabled, false);
  assert.equal(p.nodes.error.textContent, 'Could not save.');
  p.fail = false;
  input.checked = false;
  await input.fire('change');
  await p.ready();
  assert.equal(input.checked, false);
  p.setSettings({ ...Core.DEFAULT_SETTINGS, allowAboveGoal: true });
  p.change();
  await p.ready();
  assert.equal(input.checked, true);
});
test('settings switches reset enabled and checked state when both save and fallback refresh fail', async () => {
  const p = settingsPage();
  await p.ready();
  const goal = p.nodes['allow-above-goal'];
  const history = p.nodes['intention-history-enabled'];
  p.fail = true;
  p.state.rejections.set('snapshot', new Error('Worker disconnected.'));
  goal.checked = true;
  await goal.fire('change');
  await p.ready();
  assert.equal(goal.checked, false);
  assert.equal(goal.disabled, false);
  assert.equal(p.nodes.error.hidden, false);
  assert.equal(p.nodes['save-status'].textContent, '');
  history.checked = true;
  await history.fire('change');
  await p.ready();
  assert.equal(history.checked, false);
  assert.equal(history.disabled, false);
  assert.equal(p.nodes.error.hidden, false);
  assert.equal(p.nodes['save-status'].textContent, '');
  p.fail = false;
  p.state.rejections.delete('snapshot');
  goal.checked = true;
  await goal.fire('change');
  await p.ready();
  history.checked = true;
  await history.fire('change');
  await p.ready();
  assert.equal(goal.checked, true);
  assert.equal(history.checked, true);
  p.fail = true;
  p.state.rejections.set('snapshot', new Error('Worker disconnected.'));
  goal.checked = false;
  await goal.fire('change');
  await p.ready();
  assert.equal(goal.checked, true);
  assert.equal(goal.disabled, false);
  history.checked = false;
  await history.fire('change');
  await p.ready();
  assert.equal(history.checked, true);
  assert.equal(history.disabled, false);
  p.fail = false;
  goal.checked = false;
  await goal.fire('change');
  await p.ready();
  assert.equal(goal.checked, false);
  assert.equal(goal.disabled, false);
  history.checked = false;
  await history.fire('change');
  await p.ready();
  assert.equal(history.checked, false);
  assert.equal(history.disabled, false);
});
test('gated rows combine creation tracking and access limits without selectors or nudges', async () => {
  const p = settingsPage();
  await p.ready();
  const rows = p.nodes['site-settings'].children;
  assert.deepEqual(
    rows.map(row => row.children[0].children[0].textContent),
    Core.SITES.filter(site => site.gated).map(site => site.name)
  );
  assert.deepEqual(value(p), [5, 'Default']);
  for (const { id } of Core.SITES.filter(site => site.gated)) {
    assert.deepEqual(value(p, id), [5, 'From Default']);
    const c = controls(p, id),
      row = rows.find(row => row.attributes['data-site'] === id);
    assert.equal(c.tracking.checked, Core.SITES.find(site => site.id === id).defaultEnabled);
    assert.equal(c.access.disabled, !c.tracking.checked);
    assert.equal(c.tracking.parent.parent.parent, row);
    assert.equal(c.access.parent.parent.parent, row);
    assert.equal(
      c.tracking.attributes['aria-label'],
      'Limit & track on ' + Core.SITES.find(site => site.id === id).name
    );
    assert.equal(p.nodes['nudgeEnabled-site-' + id], undefined);
    assert.equal(p.nodes['nudgeMinutes-site-' + id], undefined);
  }
  for (const id of [
    'settings-overview',
    'tracking-sites',
    'access-site',
    'nudge-site',
    'nudgeEnabled-default',
    'nudgeMinutes-default'
  ])
    assert.equal(p.nodes[id], undefined);
  assert.equal(controls(p).tracking, undefined);
  assert.equal(controls(p).reset, undefined);
  assert.ok(p.messages.every(message => message.type === 'snapshot'));
});
test('all supported sites start On and retain session times when disabled', async () => {
  const p = settingsPage();
  await p.ready();
  const rows = p.nodes['site-settings'].children;
  for (const id of ['tiktok', 'instagram', 'facebook', 'youtube', 'reddit']) {
    assert.ok(
      rows.some(row => row.attributes['data-site'] === id),
      id + ' appears in the main website list'
    );
    const c = controls(p, id);
    assert.equal(
      c.tracking.attributes['aria-label'],
      'Limit & track on ' + Core.SITES.find(site => site.id === id).name
    );
    assert.equal(c.tracking.checked, true);
    assert.deepEqual(value(p, id), [5, 'From Default']);
    assert.equal(c.access.disabled, false);
    c.access.value = '12';
    await c.access.fire('change');
    await p.ready();
    p.toggle(id, false);
    await p.ready();
    assert.deepEqual(value(p, id), [12, 'Custom']);
    assert.equal(c.access.disabled, true);
  }
});
test('session times show inheritance and are inactive when Limit & track is Off', async () => {
  const p = settingsPage();
  await p.ready();
  p.setSettings({ ...Core.DEFAULT_SETTINGS, trackedSites: ['linkedin'], siteOverrides: { x: { accessMinutes: 2 } } });
  p.change();
  await p.ready();
  assert.deepEqual(value(p), [5, 'Default']);
  assert.deepEqual(value(p, 'x'), [2, 'Custom']);
  assert.deepEqual(value(p, 'linkedin'), [5, 'From Default']);
  assert.equal(controls(p, 'x').tracking.checked, false);
  assert.equal(controls(p, 'linkedin').tracking.checked, true);
  assert.equal(controls(p, 'x').reset.hidden, false);
  assert.equal(controls(p, 'x').reset.disabled, true);
  assert.equal(controls(p, 'x').access.disabled, true);
  assert.equal(controls(p, 'linkedin').access.disabled, false);
  assert.equal(controls(p, 'linkedin').reset.hidden, true);
});
test('inline access fields stay stable and keep keyboard focus across refresh', async () => {
  const p = settingsPage();
  await p.ready();
  const input = controls(p, 'x').access;
  input.focus();
  p.refresh();
  await p.ready();
  assert.equal(controls(p, 'x').access, input);
  assert.equal(p.document.activeElement, input);
  assert.equal(input.attributes['aria-label'], 'Session time for X');
  assert.equal(input.attributes['aria-describedby'], 'accessMinutes-source-site-x site-time-note');
});
test('saved session times and Default changes update all rows; resets keep Limit & track On', async () => {
  const p = settingsPage();
  await p.ready();
  const x = controls(p, 'x'),
    defaults = controls(p);
  x.access.value = '2';
  await x.access.fire('change');
  await p.ready();
  assert.deepEqual(value(p, 'x'), [2, 'Custom']);
  defaults.access.value = '12';
  await defaults.access.fire('change');
  await p.ready();
  assert.deepEqual(value(p), [12, 'Default']);
  assert.deepEqual(value(p, 'linkedin'), [12, 'From Default']);
  assert.deepEqual(value(p, 'x'), [2, 'Custom']);
  await x.reset.fire('click');
  await p.ready();
  assert.deepEqual(value(p, 'x'), [12, 'From Default']);
  assert.equal(x.reset.hidden, true);
  assert.equal(x.tracking.checked, true);
});
test('failed access saves restore persisted fields and disable only that preference group', async () => {
  const p = settingsPage();
  await p.ready();
  const x = controls(p, 'x'),
    linkedin = controls(p, 'linkedin');
  p.fail = true;
  x.access.focus();
  x.access.value = '7';
  const saving = x.access.fire('change');
  assert.equal(x.access.disabled, true);
  assert.equal(x.tracking.disabled, false);
  assert.equal(linkedin.access.disabled, false);
  const count = p.messages.length;
  await x.access.fire('change');
  assert.equal(p.messages.length, count);
  await saving;
  await p.ready();
  assert.deepEqual(value(p, 'x'), [5, 'From Default']);
  assert.equal(x.access.disabled, false);
  assert.equal(p.nodes.error.textContent, 'Could not save.');
});
test('Limit & track switches turn timing and measurements off together and keep saved values/history', async () => {
  const p = settingsPage();
  await p.ready();
  const x = controls(p, 'x');
  const input = p.toggle('x', false);
  assert.equal(input.disabled, true);
  assert.equal(x.access.disabled, true);
  await p.ready();
  assert.deepEqual(
    p.messages.find(message => message.type === 'tracking'),
    { type: 'tracking', site: 'x', enabled: false }
  );
  assert.equal(input.checked, false);
  assert.equal(input.disabled, false);
  assert.equal(controls(p, 'linkedin').tracking.checked, true);
  assert.equal(p.nodes['tracking-status-x'].textContent, 'Off');
  assert.match(p.nodes['save-status'].textContent, /X: Limit & track is off/);
  assert.equal(x.access.disabled, true);
  assert.equal(x.access.value, 'default');
  assert.equal(p.data[Core.localDate()].x.consumeSec, 60);
  assert.deepEqual(p.notifications, []);
  p.refresh();
  await p.ready();
  assert.equal(controls(p, 'x').tracking, input);
  p.toggle('x', true);
  await p.ready();
  assert.equal(input.checked, true);
  assert.equal(x.access.disabled, false);
});
test('failed creation tracking saves restore the switch and show an error', async () => {
  const p = settingsPage();
  await p.ready();
  p.fail = true;
  const input = p.toggle('linkedin', false);
  await p.ready();
  assert.equal(input.checked, true);
  assert.equal(input.disabled, false);
  assert.equal(controls(p, 'linkedin').access.disabled, false);
  assert.equal(p.nodes.error.textContent, 'Could not save.');
  assert.deepEqual(p.notifications, []);
});
test('external preferences update existing site rows, including all creation tracking off', async () => {
  const p = settingsPage();
  await p.ready();
  p.setSettings({ ...Core.DEFAULT_SETTINGS, trackedSites: [] });
  p.change();
  await p.ready();
  for (const { id, gated } of Core.SITES) {
    assert.equal(controls(p, id).tracking.checked, false);
    if (gated) {
      assert.equal(controls(p, id).access.value, 'default');
      assert.equal(controls(p, id).access.disabled, true);
    } else assert.equal(controls(p, id).access, undefined);
  }
  assert.equal(p.data[Core.localDate()].x.consumeSec, 60);
});
test('Settings derives gate controls from capabilities rather than a list of known site IDs', async () => {
  const length = Core.SITES.length;
  Core.SITES.push({ id: 'example', name: 'Example', gated: true }, { id: 'reading', name: 'Reading', gated: false });
  try {
    const p = settingsPage({ settings: { trackedSites: ['example', 'reading'] } });
    await p.ready();
    assert.equal(controls(p, 'example').access.value, 'default');
    assert.equal(controls(p, 'example').tracking.attributes['aria-label'], 'Limit & track on Example');
    assert.equal(controls(p, 'reading').access, undefined);
    assert.equal(controls(p, 'reading').tracking.attributes['aria-label'], 'Track creating & consuming on Reading');
    p.toggle('example', false);
    await p.ready();
    assert.equal(controls(p, 'example').access.disabled, true);
    assert.match(p.nodes['save-status'].textContent, /Example: Limit & track is off/);
    assert.equal(controls(p, 'reading').tracking.checked, true);
  } finally {
    Core.SITES.splice(length);
  }
});

test('tracking-only integrations start off and save independently without session controls', async () => {
  const sites = [
    { id: 'reading', name: 'Reading' },
    { id: 'writing', name: 'Writing' },
    { id: 'video', name: 'Video' },
    { id: 'community', name: 'Community' },
    { id: 'social', name: 'Social' }
  ];
  const length = Core.SITES.length;
  Core.SITES.push(
    ...sites
      .filter(site => !Core.SITES.some(existing => existing.id === site.id))
      .map(site => ({ ...site, gated: false, defaultEnabled: false }))
  );
  try {
    const p = settingsPage();
    await p.ready();
    const rows = p.nodes['tracking-only-settings'].children;
    assert.equal(p.nodes['tracking-only-section'].hidden, false);
    assert.deepEqual(
      rows.map(row => row.children[0].children[0].textContent),
      Core.SITES.filter(site => !site.gated).map(site => site.name)
    );
    for (const { id, name } of sites) {
      const c = controls(p, id),
        row = rows.find(row => row.attributes['data-site'] === id);
      assert.equal(c.tracking.checked, false);
      assert.equal(c.tracking.disabled, false);
      assert.equal(c.tracking.attributes.role, 'switch');
      assert.equal(c.tracking.attributes['aria-label'], 'Track creating & consuming on ' + name);
      assert.equal(c.tracking.attributes['aria-describedby'], 'tracking-only-note tracking-status-' + id);
      assert.equal(c.access, undefined);
      assert.equal(c.reset, undefined);
      assert.equal(c.source, undefined);
      assert.equal(row.children.length, 1);
      c.tracking.focus();
      const release = p.holdMessage('tracking');
      p.toggle(id, true);
      assert.equal(c.tracking.disabled, true);
      assert.equal(row.attributes['aria-busy'], 'true');
      assert.equal(controls(p, 'x').access.disabled, false);
      p.refresh();
      await p.ready();
      assert.equal(c.tracking.checked, true);
      assert.equal(c.tracking.disabled, true);
      release();
      await p.ready();
      assert.equal(c.tracking.checked, true);
      assert.equal(c.tracking.disabled, false);
      assert.equal(row.attributes['aria-busy'], 'false');
      assert.equal(p.document.activeElement, c.tracking);
      assert.ok(p.settings.trackedSites.includes(id));
      const reopened = settingsPage({ settings: p.settings });
      await reopened.ready();
      assert.equal(controls(reopened, id).tracking.checked, true);
      assert.equal(controls(reopened, id).access, undefined);
      p.fail = true;
      p.toggle(id, false);
      await p.ready();
      assert.equal(c.tracking.checked, true);
      assert.equal(c.tracking.disabled, false);
      assert.equal(p.nodes.error.textContent, 'Could not save.');
      p.fail = false;
      p.toggle(id, false);
      await p.ready();
      assert.equal(c.tracking.checked, false);
      assert.equal(p.settings.trackedSites.includes(id), false);
      assert.match(p.nodes['save-status'].textContent, /Creation-score tracking is off/);
    }
    assert.equal(
      p.messages.some(message => message.type === 'access-duration'),
      false
    );
    assert.equal(p.nodes['scroll-friction-enabled'].checked, true);
    assert.equal(p.nodes['scroll-friction-strength'].value, 50);
    assert.equal(p.data[Core.localDate()].x.consumeSec, 60);
  } finally {
    Core.SITES.splice(length);
  }
});
test('removed integrations have no editable row and keep recorded history', async () => {
  const p = settingsPage({ [Core.localDate()]: { retired: { consumeSec: 120 } } });
  await p.ready();
  assert.equal(p.nodes['site-settings'].children.length, Core.SITES.filter(site => site.gated).length);
  assert.equal(p.nodes['tracking-only-settings'].children.length, Core.SITES.filter(site => !site.gated).length);
  assert.equal(p.nodes['track-retired'], undefined);
  assert.equal(p.data[Core.localDate()].retired.consumeSec, 120);
});
test('Default access limits validate whole minutes and recover failed saves', async () => {
  const p = settingsPage();
  await p.ready();
  const input = controls(p).access;
  assert.equal(input.value, 5);
  assert.equal(input.disabled, false);
  input.value = '12';
  await input.fire('change');
  await p.ready();
  assert.deepEqual(
    p.messages.find(message => message.type === 'access-duration'),
    { type: 'access-duration', minutes: 12 }
  );
  assert.equal(input.value, 12);
  for (const minutes of ['0', '241', '1.5', '']) {
    const count = p.messages.length;
    input.value = minutes;
    await input.fire('change');
    assert.equal(p.messages.length, count);
    assert.match(p.nodes.error.textContent, /whole number/);
  }
  input.focus();
  p.fail = true;
  input.value = '7';
  await input.fire('change');
  await p.ready();
  assert.equal(p.nodes.error.textContent, 'Could not save.');
  assert.equal(input.value, 12);
  assert.equal(input.disabled, false);
});
test('declining permission resets Website time without sending an opt-in message', async () => {
  const p = settingsPage();
  await p.ready();
  p.state.permission = false;
  p.nodes['website-time-enabled'].checked = true;
  await p.nodes['website-time-enabled'].fire('change');
  await p.ready();
  assert.equal(p.state.requested, 1);
  assert.equal(p.nodes['website-time-enabled'].checked, false);
  assert.match(p.nodes.error.textContent, /Permission declined/);
  assert.equal(
    p.messages.some(message => message.type === 'website-time-setting'),
    false
  );
});
test('failed Website time enabling revokes granted permissions and preserves the save error', async () => {
  for (const removalFails of [false, true]) {
    const p = settingsPage();
    await p.ready();
    p.state.rejections.set('website-time-setting', new Error('Website time save rejected.'));
    p.state.removeFails = removalFails;
    p.nodes['website-time-enabled'].checked = true;
    await p.nodes['website-time-enabled'].fire('change');
    await p.ready();
    assert.equal(p.state.requested, 1);
    assert.equal(p.state.removed, 1);
    assert.equal(p.nodes['website-time-enabled'].checked, false);
    assert.equal(p.nodes.error.textContent, 'Website time save rejected.');
  }
});
test('Website time enable requests permission; disable revokes it and preserves totals', async () => {
  const p = settingsPage({ _websiteTime: { [Core.localDate()]: { 'example.com': 120 } } });
  await p.ready();
  p.nodes['website-time-enabled'].checked = true;
  await p.nodes['website-time-enabled'].fire('change');
  await p.ready();
  assert.equal(p.nodes['website-time-enabled'].checked, true);
  assert.equal(p.state.requested, 1);
  p.nodes['website-time-enabled'].checked = false;
  await p.nodes['website-time-enabled'].fire('change');
  await p.ready();
  assert.equal(p.state.removed, 1);
  assert.equal(p.nodes['website-time-enabled'].checked, false);
  assert.equal(p.data._websiteTime[Core.localDate()]['example.com'], 120);
});
test('creation tracking and Website time remain independent in both directions', async () => {
  const p = settingsPage({}, true);
  await p.ready();
  p.toggle('x', false);
  p.toggle('linkedin', false);
  await p.ready();
  assert.equal(p.nodes['website-time-enabled'].checked, true);
  assert.equal(p.state.removed, 0);
  assert.match(p.nodes['website-status'].textContent, /Website time is on/);
  p.nodes['website-time-enabled'].checked = false;
  await p.nodes['website-time-enabled'].fire('change');
  await p.ready();
  assert.equal(controls(p, 'x').tracking.checked, false);
  assert.equal(controls(p, 'linkedin').tracking.checked, false);
  p.toggle('x', true);
  await p.ready();
  assert.equal(p.nodes['website-time-enabled'].checked, false);
  assert.equal(p.state.requested, 0);
});
test('Settings exposes four native sections with only Websites open initially', () => {
  const html = fs.readFileSync(path.join(__dirname, 'settings.html'), 'utf8');
  const sections = [...html.matchAll(/<details id="([^"]+)" class="settings-section" name="settings-group"( open)?>/g)];
  assert.deepEqual(
    sections.map(match => match[1]),
    ['websites-settings', 'browsing-settings', 'privacy-settings', 'data-settings']
  );
  assert.deepEqual(
    sections.map(match => !!match[2]),
    [true, false, false, false]
  );
  assert.equal([...html.matchAll(/<h1\b/g)].length, 1);
});
test('site access resets preserve saved legacy preferences without exposing or activating nudges', async () => {
  const p = settingsPage();
  await p.ready();
  p.setSettings({
    ...Core.DEFAULT_SETTINGS,
    nudgeEnabled: true,
    nudgeMinutes: 1,
    siteOverrides: { x: { nudgeEnabled: true, nudgeMinutes: 3 } }
  });
  p.change();
  await p.ready();
  const x = controls(p, 'x');
  assert.equal(x.access.value, 'default');
  assert.equal(x.reset.hidden, true);
  x.access.value = '2';
  await x.access.fire('change');
  await p.ready();
  assert.deepEqual(
    p.messages.find(message => message.type === 'access-duration'),
    { type: 'access-duration', site: 'x', minutes: 2 }
  );
  assert.equal(x.access.value, 2);
  assert.equal(x.reset.hidden, false);
  assert.equal(controls(p, 'linkedin').access.value, 'default');
  controls(p).access.value = '12';
  await controls(p).access.fire('change');
  await p.ready();
  assert.equal(x.access.value, 2);
  await x.reset.fire('click');
  await p.ready();
  assert.equal(x.access.value, 'default');
  assert.equal(x.reset.hidden, true);
  assert.deepEqual(p.messages.filter(message => message.type === 'access-duration').at(-1), {
    type: 'access-duration',
    site: 'x',
    minutes: null
  });
  assert.deepEqual(p.settings.siteOverrides.x, { nudgeEnabled: true, nudgeMinutes: 3 });
  assert.equal(p.settings.nudgeEnabled, true);
  assert.equal(p.nodes['nudgeEnabled-site-x'], undefined);
  assert.ok(p.messages.every(message => message.type !== 'settings'));
});
test('failed session-time resets retain custom limits and do not change enabled sites', async () => {
  const p = settingsPage();
  await p.ready();
  p.setSettings({
    ...Core.DEFAULT_SETTINGS,
    accessMinutes: 12,
    trackedSites: ['x'],
    siteOverrides: { x: { accessMinutes: 2 } }
  });
  p.change();
  await p.ready();
  const x = controls(p, 'x');
  p.fail = true;
  const saving = x.reset.fire('click');
  assert.equal(x.reset.disabled, true);
  assert.equal(x.access.disabled, true);
  assert.equal(x.tracking.disabled, false);
  await saving;
  await p.ready();
  assert.deepEqual(value(p, 'x'), [2, 'Custom']);
  assert.equal(x.reset.hidden, false);
  assert.equal(x.reset.disabled, false);
  assert.equal(p.nodes.error.textContent, 'Could not save.');
  assert.equal(x.tracking.checked, true);
  assert.equal(controls(p, 'linkedin').tracking.checked, false);
  p.fail = false;
  await x.reset.fire('click');
  await p.ready();
  assert.deepEqual(value(p, 'x'), [12, 'From Default']);
  assert.equal(x.tracking.checked, true);
});
test('Off disables session edits/reset; failed activation stays Off and reactivation restores saved time', async () => {
  const p = settingsPage();
  await p.ready();
  const x = controls(p, 'x');
  x.access.value = '2';
  await x.access.fire('change');
  await p.ready();
  p.toggle('x', false);
  await p.ready();
  assert.equal(x.access.disabled, true);
  assert.equal(x.reset.disabled, true);
  const count = p.messages.length;
  await x.access.fire('change');
  await x.reset.fire('click');
  assert.equal(p.messages.length, count);
  p.fail = true;
  p.toggle('x', true);
  await p.ready();
  assert.equal(x.tracking.checked, false);
  assert.equal(x.access.disabled, true);
  controls(p).access.value = '12';
  p.fail = false;
  await controls(p).access.fire('change');
  await p.ready();
  p.toggle('x', true);
  await p.ready();
  assert.deepEqual(value(p, 'x'), [2, 'Custom']);
  assert.equal(x.access.disabled, false);
  assert.equal(x.reset.disabled, false);
});
test('refresh does not overwrite in-progress site access edits', async () => {
  const p = settingsPage();
  await p.ready();
  const input = controls(p, 'x').access;
  input.focus();
  input.value = '15';
  p.change();
  await p.ready();
  assert.equal(input.value, '15');
});
test('saving creation tracking does not overwrite an unsaved access edit in another row', async () => {
  const p = settingsPage();
  await p.ready();
  const linkedin = controls(p, 'linkedin');
  linkedin.access.focus();
  linkedin.access.value = '18';
  p.toggle('x', false);
  await p.ready();
  assert.equal(linkedin.access.value, '18');
  assert.equal(p.document.activeElement, linkedin.access);
  assert.equal(controls(p, 'x').tracking.checked, false);
});
test('a failed reload after saving reports an error and a later refresh recovers the persisted limit', async () => {
  const p = settingsPage();
  await p.ready();
  const input = controls(p, 'x').access;
  p.state.failSnapshot = true;
  input.value = '2';
  await input.fire('change');
  await p.ready();
  assert.equal(input.disabled, false);
  assert.equal(p.nodes.error.textContent, 'Could not save.');
  assert.equal(p.nodes['save-status'].textContent, '');
  p.state.failSnapshot = false;
  p.refresh();
  await p.ready();
  assert.deepEqual(value(p, 'x'), [2, 'Custom']);
});
test('concurrent inline saves preserve site limits, Default values and creation tracking independently', async () => {
  const p = settingsPage();
  await p.ready();
  const defaults = controls(p),
    x = controls(p, 'x'),
    linkedin = controls(p, 'linkedin');
  defaults.access.value = '12';
  x.access.value = '2';
  linkedin.access.value = '3';
  x.tracking.checked = false;
  await Promise.all([
    defaults.access.fire('change'),
    x.access.fire('change'),
    linkedin.access.fire('change'),
    x.tracking.fire('change')
  ]);
  await p.ready();
  assert.deepEqual(value(p), [12, 'Default']);
  assert.deepEqual(value(p, 'x'), [2, 'Custom']);
  assert.deepEqual(value(p, 'linkedin'), [3, 'Custom']);
  assert.equal(x.tracking.checked, false);
  assert.equal(linkedin.tracking.checked, true);
  assert.equal(p.data[Core.localDate()].x.consumeSec, 60);
});
test('a tracking save can finish while its session-duration save remains pending', async () => {
  const p = settingsPage();
  await p.ready();
  const x = controls(p, 'x');
  const release = p.holdMessage('access-duration');
  x.access.value = '2';
  const savingDuration = x.access.fire('change');
  x.tracking.checked = false;
  await x.tracking.fire('change');
  assert.equal(x.tracking.disabled, false);
  assert.equal(x.tracking.checked, false);
  assert.equal(x.access.value, '2');
  assert.equal(x.access.disabled, true);
  const before = p.messages.length;
  await x.access.fire('change');
  assert.equal(p.messages.length, before);
  release();
  await savingDuration;
  assert.deepEqual(value(p, 'x'), [2, 'Custom']);
  assert.equal(x.tracking.checked, false);
  assert.equal(x.access.disabled, true);
  assert.equal(x.reset.disabled, true);
  assert.equal(x.reset.hidden, false);
  assert.deepEqual(p.notifications, []);
});

test('tracking saves immediately disable both duration groups and prevent wait edits until acknowledgement', async () => {
  for (const fail of [false, true]) {
    const p = settingsPage();
    await p.ready();
    p.setSettings({ ...Core.DEFAULT_SETTINGS, siteOverrides: { x: { accessMinutes: 2, waitMinutes: 2 } } });
    p.change();
    await p.ready();
    const x = controls(p, 'x'),
      wait = p.nodes['waitMinutes-site-x'];
    const row = p.nodes['site-settings'].children.find(row => row.attributes['data-site'] === 'x');
    x.access.value = 'custom';
    await x.access.fire('change');
    wait.value = 'custom';
    await wait.fire('change');
    const durationControls = [
      x.access,
      x.reset,
      x.custom,
      x.apply,
      x.cancel,
      wait,
      p.nodes['wait-reset-x'],
      p.nodes['customWaitMinutes-site-x'],
      p.nodes['custom-wait-save-site-x'],
      p.nodes['custom-wait-cancel-site-x']
    ];
    assert.ok(durationControls.every(control => !control.disabled));
    const release = p.holdMessage('tracking');
    p.fail = fail;
    x.tracking.checked = false;
    const saving = x.tracking.fire('change');
    assert.equal(x.tracking.disabled, true);
    assert.ok(durationControls.every(control => control.disabled));
    assert.equal(row.attributes['aria-busy'], 'true');
    const before = p.messages.length;
    await wait.fire('change');
    await p.nodes['wait-reset-x'].fire('click');
    await p.nodes['custom-wait-duration-site-x'].fire('submit', { preventDefault() {} });
    assert.equal(p.messages.length, before);
    assert.equal(controls(p, 'linkedin').access.disabled, false);
    assert.equal(p.nodes['waitMinutes-site-linkedin'].disabled, false);
    release();
    await saving;
    await p.ready();
    assert.equal(x.tracking.disabled, false);
    assert.equal(x.tracking.checked, fail);
    assert.ok(durationControls.every(control => control.disabled === !fail));
    assert.equal(row.attributes['aria-busy'], 'false');
    assert.equal(p.nodes.error.hidden, !fail);
    assert.equal(p.settings.siteOverrides.x.waitMinutes, 2);
  }
});

test('paired time selectors identify their site and setting without relying on table headings', async () => {
  const p = settingsPage();
  await p.ready();
  for (const site of [{ id: '', name: 'Default' }, ...Core.SITES.filter(site => site.gated)]) {
    const suffix = site.id ? 'site-' + site.id : 'default';
    assert.equal(p.nodes['accessMinutes-' + suffix].attributes['aria-label'], 'Session time for ' + site.name);
    assert.equal(p.nodes['waitMinutes-' + suffix].attributes['aria-label'], 'Intention wait for ' + site.name);
  }
});
test('intention wait controls save defaults, overrides, reset, custom values and errors', async () => {
  const p = settingsPage();
  await p.ready();
  const input = p.nodes['waitMinutes-default'],
    site = p.nodes['waitMinutes-site-x'];
  assert.equal(input.value, 5);
  assert.equal(site.value, 'default');
  input.value = '1';
  await input.fire('change');
  await p.ready();
  assert.equal(p.settings.waitMinutes, 1);
  site.value = 'custom';
  await site.fire('change');
  await p.ready();
  p.nodes['customWaitMinutes-site-x'].value = '2';
  await p.nodes['custom-wait-duration-site-x'].fire('submit', { preventDefault() {} });
  await p.ready();
  assert.equal(site.value, 2);
  await p.nodes['wait-reset-x'].fire('click');
  await p.ready();
  assert.equal(site.value, 'default');
  p.fail = true;
  input.value = '10';
  await input.fire('change');
  await p.ready();
  assert.equal(input.value, 1);
  assert.equal(p.nodes.error.hidden, false);
});
