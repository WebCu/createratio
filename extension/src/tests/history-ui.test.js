'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { page, Core } = require('./ui-harness.js');
test('popup and dashboard score cards follow the score colour band, staying neutral for a fresh day', async () => {
  for (const name of ['popup', 'dashboard']) {
    const p = page(name, {});
    await p.ready();
    assert.equal(p.nodes.score.textContent, '0.00');
    assert.equal(p.nodes.score.style.color, '');
    assert.equal(p.nodes['score-card'].attributes['data-score'], 'none');
    assert.match(p.nodes['score-status'].textContent, /fresh start/i);
    p.setDay({ x: { consumeSec: 60 } });
    p.refresh();
    await p.ready();
    assert.equal(p.nodes.score.style.color, Core.scoreColor(0));
    assert.equal(p.nodes['score-card'].attributes['data-score'], 'low');
    p.setDay({ x: { createSec: 45, consumeSec: 60 } });
    p.refresh();
    await p.ready();
    assert.equal(p.nodes.score.style.color, Core.scoreColor(0.75));
    assert.equal(p.nodes['score-card'].attributes['data-score'], 'mid');
    p.setDay({ x: { consumeSec: 60, posts: 1 } });
    p.refresh();
    await p.ready();
    assert.equal(p.nodes.score.style.color, Core.scoreColor(2));
    assert.equal(p.nodes['score-card'].attributes['data-score'], 'high');
    p.setDay({});
    p.refresh();
    await p.ready();
    assert.equal(p.nodes.score.style.color, '');
    assert.equal(p.nodes['score-card'].attributes['data-score'], 'none');
  }
});
test('popup and dashboard distinguish an exact 1.00 tie from scores above 1.00 while keeping the green band', async () => {
  for (const name of ['popup', 'dashboard']) {
    const p = page(name, { [Core.localDate()]: { x: { createSec: 60, consumeSec: 60 } } });
    await p.ready();
    assert.equal(p.nodes.score.textContent, '1.00');
    assert.equal(p.nodes.score.style.color, Core.scoreColor(1));
    assert.equal(p.nodes['score-card'].attributes['data-score'], 'high');
    assert.equal(p.nodes['score-status'].textContent, 'You’re making as much as you’re taking in.');

    p.setDay({ x: { consumeSec: 120, posts: 1 } });
    p.refresh();
    await p.ready();
    assert.equal(p.nodes.score.textContent, '1.00');
    assert.equal(p.nodes['score-card'].attributes['data-score'], 'high');
    assert.equal(p.nodes['score-status'].textContent, 'You’re making as much as you’re taking in.');

    p.setDay({ x: { createSec: 61, consumeSec: 60 } });
    p.refresh();
    await p.ready();
    assert.equal(p.nodes['score-card'].attributes['data-score'], 'high');
    assert.equal(p.nodes['score-status'].textContent, 'You’re making more than you’re taking in.');

    p.setDay({ x: { createSec: 59, consumeSec: 60 } });
    p.refresh();
    await p.ready();
    assert.equal(p.nodes['score-card'].attributes['data-score'], 'mid');
    assert.equal(p.nodes['score-status'].textContent, 'A little more creating gets you to 1.0.');
  }
});
test('Settings exports both retained histories in the existing CSV formats', async () => {
  const today = Core.localDate();
  const data = {
    [today]: { retired: { consumeSec: 60, posts: 1 } },
    _websiteTime: { [today]: { 'example.com': 120 } }
  };
  const p = page('settings', data);
  await p.ready();
  await p.nodes['export-ratio'].fire('click');
  await p.nodes['export-websites'].fire('click');
  assert.deepEqual(
    p.state.downloads.map(download => download.filename),
    [`CreateRatio-${today}.csv`, `CreateRatio-websites-${today}.csv`]
  );
  assert.match(await p.blobs[0].text(), /retired/);
  assert.match(await p.blobs[1].text(), /example\.com/);
  assert.deepEqual(p.data, data);
  assert.equal(p.nodes['export-ratio'].disabled, false);
});
test('clearing activity history keeps intention history separately reviewable', async () => {
  const intentions = [{ site: 'x', reason: 'Reply to a colleague', requestedAt: 1 }];
  const p = page('settings', { [Core.localDate()]: { x: { posts: 1 } }, _intentions: intentions });
  await p.ready();
  await p.nodes['clear-history'].fire('click');
  assert.equal(p.data[Core.localDate()], undefined);
  assert.deepEqual(p.data._intentions, intentions);
});
test('cancelling Clear history does not send a destructive message', async () => {
  const p = page('settings');
  await p.ready();
  p.state.confirm = false;
  await p.nodes['clear-history'].fire('click');
  assert.equal(p.state.confirmations.length, 1);
  assert.match(p.state.confirmations[0], /cannot be undone/);
  assert.equal(
    p.messages.some(message => message.type === 'clear-history'),
    false
  );
  assert.equal(p.data[Core.localDate()].x.consumeSec, 60);
});
test('confirmed clearing removes both histories, not settings, and restores the control', async () => {
  const p = page('settings', {
    [Core.localDate()]: { x: { posts: 1 } },
    _websiteTime: { [Core.localDate()]: { 'example.com': 120 } },
    settings: { accessMinutes: 12 }
  });
  await p.ready();
  await p.nodes['clear-history'].fire('click');
  assert.equal(p.data[Core.localDate()], undefined);
  assert.equal(p.data._websiteTime, undefined);
  assert.equal(p.data.settings.accessMinutes, 12);
  assert.equal(p.nodes['clear-history'].disabled, false);
  assert.match(p.nodes['save-status'].textContent, /History cleared/);
});
test('failed clearing or export reports errors without changing stored history or downloading', async () => {
  const p = page('settings');
  await p.ready();
  p.fail = true;
  await p.nodes['clear-history'].fire('click');
  assert.equal(p.data[Core.localDate()].x.consumeSec, 60);
  assert.equal(p.nodes['clear-history'].disabled, false);
  assert.equal(p.nodes.error.textContent, 'Could not save.');
  await p.nodes['export-ratio'].fire('click');
  assert.deepEqual(p.state.downloads, []);
  assert.equal(p.nodes['export-ratio'].disabled, false);
});
test('dashboard requests only the active website range and refreshes after a rapid switch', async () => {
  const p = page('dashboard', { _websiteTime: { [Core.localDate()]: { 'example.com': 120 } } });
  p.nodes['websites-view'].fire('click');
  await p.ready();
  assert.equal(p.nodes['website-total'].textContent, '2m 0s');
  p.nodes['website-range'].value = 'today';
  p.nodes['website-range'].fire('change');
  await p.ready();
  assert.deepEqual(p.messages.filter(message => message.type === 'history').at(-1), {
    type: 'history',
    kind: 'websites',
    range: 'today'
  });
  assert.deepEqual(p.state.storageReads, ['_pendingUpdate']);
});
test('storage changes caused by a snapshot do not create a refresh feedback loop', async () => {
  const p = page('dashboard');
  await p.ready();
  p.state.snapshotChanges = true;
  const before = p.messages.length;
  p.refresh();
  await p.ready();
  await p.ready();
  assert.equal(p.messages.length - before, 2);
});
test('an empty selected website range does not disable exporting other retained days', async () => {
  const older = Core.recentDates(30)[0];
  const p = page('dashboard', { _websiteTime: { [older]: { 'older.test': 120 } } });
  await p.ready();
  p.nodes['websites-view'].fire('click');
  await p.ready();
  p.nodes['website-range'].value = 'today';
  p.nodes['website-range'].fire('change');
  await p.ready();
  assert.equal(p.nodes['website-total'].textContent, '0s');
  assert.equal(p.nodes['website-export'].disabled, false);
  await p.nodes['website-export'].fire('click');
  assert.match(await p.blobs[0].text(), /older\.test/);
});
