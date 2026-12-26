'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { page, Core, accessState } = require('../../tests/ui-harness.js');
test('popup displays the installed version even with no activity or a failed snapshot', async () => {
  const p = page('popup', {});
  await p.ready();
  assert.equal(p.nodes.score.textContent, '0.00');
  assert.equal(p.nodes['extension-version']?.textContent, 'v1.2.3');
  p.state.rejections.set('snapshot', new Error('Worker disconnected.'));
  p.refresh();
  await p.ready();
  assert.equal(p.nodes.error.textContent, 'Worker disconnected.');
  assert.equal(p.nodes['extension-version'].textContent, 'v1.2.3');
});
test('popup sharing loads only today on demand and recovers from history failure', async () => {
  const p = page('popup');
  await p.ready();
  assert.ok(p.messages.every(message => message.type === 'snapshot'));
  p.state.replies.set('history', { ok: true });
  await p.nodes['share-create'].fire('click');
  assert.deepEqual(p.messages.at(-1), { type: 'history', kind: 'ratio', range: 'today' });
  assert.equal(p.nodes['share-error'].textContent, 'Unable to create share card.');
  assert.equal(p.nodes['share-result'].hidden, true);
  assert.equal(p.nodes['share-download'].disabled, true);
  assert.equal(p.nodes['share-create'].disabled, false);
  p.refresh();
  await p.ready();
  assert.equal(
    p.nodes['share-error'].textContent,
    'Unable to create share card.',
    'score refresh must not erase sharing errors'
  );
  p.state.rejections.set('history', new Error('Worker disconnected.'));
  p.state.replies.delete('history');
  await p.nodes['share-create'].fire('click');
  assert.equal(p.nodes['share-error'].textContent, 'Worker disconnected.');
  assert.equal(p.nodes['share-create'].disabled, false);
});
test('popup rejects malformed replies without changing totals or claiming a session ended', async () => {
  const p = page('popup');
  await p.ready();
  p.state.replies.set('snapshot', { ok: 'true', day: { x: { consumeSec: 600 } }, access: {} });
  p.refresh();
  await p.ready();
  assert.equal(p.nodes['consume-min'].textContent, '1.0m');
  assert.equal(p.nodes.error.textContent, 'Unable to load your data.');
  p.state.replies.delete('snapshot');
  p.state.access = { x: accessState('x', { remainingMs: 60000 }) };
  p.change();
  await p.ready();
  p.state.replies.set('access-end', { ok: true });
  const button = p.nodes['access-sites'].children[0].children[1];
  await button.fire('click');
  assert.equal(button.textContent, 'End session');
  assert.equal(button.disabled, false);
  assert.equal(p.nodes.error.textContent, 'Unable to end session.');
});
test('popup keeps today summary and leaves session times and detailed stats to full pages', async () => {
  const p = page('popup');
  await p.ready();
  assert.equal(p.nodes['consume-min'].textContent, '1.0m');
  assert.equal(p.nodes.score.textContent, '0.00');
  for (const id of [
    'access-minutes',
    'nudge-enabled',
    'nudge-minutes',
    'tracking-sites',
    'website-time-enabled',
    'chart',
    'export'
  ])
    assert.equal(p.nodes[id], undefined);
  const html = fs.readFileSync(path.join(__dirname, 'popup.html'), 'utf8');
  assert.match(html, /Creation score today/);
  assert.match(html, /href="dashboard.html"/);
  assert.doesNotMatch(html, /type="(?:checkbox|number)"/);
  await p.nodes.settings.fire('click');
  assert.equal(p.state.optionsOpened, 1);
});
test('popup shows active and paused budgets and retains request/end access actions', async () => {
  const p = page('popup');
  await p.ready();
  p.state.access = { x: accessState('x', { remainingMs: 280000 }), linkedin: accessState('linkedin') };
  p.change();
  await p.ready();
  const rows = p.nodes['access-sites'].children;
  assert.equal(rows[0].children[0].children[1].textContent, '4:40 left · paused');
  assert.equal(rows[0].children[1].textContent, 'End session');
  assert.equal(rows[0].attributes['aria-label'], 'X access');
  assert.equal(rows[0].children[1].attributes['aria-label'], 'End session for X');
  assert.equal(rows[0].children[1].attributes['aria-describedby'], rows[0].children[0].children[1].id);
  assert.equal(rows[1].children[1].attributes['aria-label'], 'Request access to LinkedIn');
  await rows[1].children[1].fire('click');
  assert.equal(p.state.tabs[0].url, 'chrome-extension://test/blocked.html?site=linkedin');
  p.refresh();
  await p.ready();
  assert.equal(
    p.nodes['access-sites'].children[0].children[1],
    rows[0].children[1],
    'refresh preserves keyboard focus on the access button'
  );
  await rows[0].children[1].fire('click');
  assert.deepEqual(
    p.messages.find(m => m.type === 'access-end'),
    { type: 'access-end', site: 'x' }
  );
  assert.equal(p.nodes['access-sites'].children[0].children[1].textContent, 'Request access');
  assert.equal(rows[0].children[1].attributes['aria-label'], 'Request access to X');
  p.state.access.x = accessState('x', { remainingMs: 60000, expiresAt: Date.now() + 60000 });
  p.change();
  await p.ready();
  assert.doesNotMatch(p.nodes['access-sites'].children[0].children[0].children[1].textContent, /paused/);
  p.state.access.x = accessState('x', { remainingMs: 60000, expiresAt: Date.now() - 5000 });
  p.change();
  await p.ready();
  assert.equal(p.nodes['access-sites'].children[0].children[0].children[1].textContent, '0:00 left');
});
test('popup opens Off sites directly without requesting a session', async () => {
  const p = page('popup');
  await p.ready();
  p.state.access = { x: accessState('x', { enabled: false }) };
  p.change();
  await p.ready();
  const row = p.nodes['access-sites'].children[0];
  assert.equal(row.children[0].children[1].textContent, 'Limit & track off');
  assert.equal(row.children[1].textContent, 'Open site');
  assert.equal(row.children[1].attributes['aria-label'], 'Open site: X');
  await row.children[1].fire('click');
  assert.equal(p.state.tabs[0].url, 'https://x.com/home');
  assert.ok(p.messages.every(message => message.type === 'snapshot'));
});
test('popup opens a goal-allowed site directly rather than offering request or end session', async () => {
  const p = page('popup');
  await p.ready();
  p.state.access = { x: accessState('x', { goalAllowed: true }) };
  p.change();
  await p.ready();
  const row = p.nodes['access-sites'].children[0];
  assert.equal(row.children[0].children[1].textContent, 'Open · above daily goal');
  assert.equal(row.children[1].attributes['aria-label'], 'Open site: X');
  assert.equal(row.children[1].textContent, 'Open site');
  await row.children[1].fire('click');
  assert.equal(p.state.tabs[0].url, 'https://x.com/home');
  assert.equal(
    p.messages.some(m => m.type === 'access-end'),
    false
  );
  p.state.access.x = { ...p.state.access.x, remainingMs: 60000, refilledAt: Date.now() };
  p.change();
  await p.ready();
  assert.equal(row.children[0].children.length, 3, 'goal-based access does not show a timed-session refill');
  assert.equal(row.children[0].children[2].hidden, true, 'without a pending wait there is nothing to manage');
});

test('popup links to the pending wait without replacing direct goal-based access', async () => {
  const p = page('popup');
  await p.ready();
  p.state.access = { x: accessState('x', { goalAllowed: true, readyAt: 1000 }) };
  p.change();
  await p.ready();
  const [label, button] = p.nodes['access-sites'].children[0].children;
  const link = label.children[2];
  assert.equal(link.hidden, false);
  assert.equal(link.href, 'chrome-extension://test/blocked.html?site=x');
  assert.equal(link.target, '_blank');
  assert.equal(link.attributes['aria-label'], 'Manage pending wait for X');
  await button.fire('click');
  assert.equal(p.state.tabs[0].url, 'https://x.com/home');
  p.state.access.x.readyAt = null;
  p.change();
  await p.ready();
  assert.equal(link.hidden, true);
});

test('popup animates a daily refill once without replacing the countdown or access button', async () => {
  const p = page('popup');
  await p.ready();
  p.state.access = { x: accessState('x', { remainingMs: 300000, refilledAt: Date.now() }) };
  p.change();
  await p.ready();
  const row = p.nodes['access-sites'].children[0],
    label = row.children[0];
  const notice = label.lastChild,
    button = row.children[1];
  assert.equal(notice.children[0].textContent, 'Time refilled');
  assert.equal(label.children[1].textContent, '5:00 left · paused');
  p.refresh();
  await p.ready();
  assert.equal(label.lastChild, notice);
  assert.equal(row.children[1], button);
  await button.fire('click');
  await p.ready();
  assert.equal(label.children.length, 3);
  assert.equal(button.textContent, 'Request access');
});
test('popup exposes all access actions without session-time editing', async () => {
  const p = page('popup');
  await p.ready();
  p.state.access = Object.fromEntries(
    Core.SITES.filter(site => site.gated).map(site => [site.id, accessState(site.id, { remainingMs: 60000 })])
  );
  p.change();
  await p.ready();
  assert.equal(p.nodes['access-sites'].children.length, Core.SITES.filter(site => site.gated).length);
  for (const site of Core.SITES) assert.equal(p.nodes['session-time-' + site.id], undefined);
  assert.equal(
    p.messages.some(message => message.type === 'access-duration'),
    false
  );
  await p.nodes.settings.fire('click');
  assert.equal(p.state.optionsOpened, 1);
});
test('popup refresh keeps visible totals current, including historical integrations', async () => {
  const p = page('popup');
  await p.ready();
  p.setDay({ retired: { consumeSec: 120, posts: 1 } });
  p.refresh();
  await p.ready();
  assert.equal(p.nodes['consume-min'].textContent, '2.0m');
  assert.equal(p.nodes.score.textContent, '1.00');
  assert.ok(p.messages.every(m => m.type === 'snapshot'));
  assert.equal(p.state.requested, 0);
});
test('failed access actions show an error and leave the button usable', async () => {
  const p = page('popup');
  await p.ready();
  p.state.access = { x: accessState('x', { remainingMs: 60000 }) };
  p.change();
  await p.ready();
  p.fail = true;
  const button = p.nodes['access-sites'].children[0].children[1];
  await button.fire('click');
  assert.equal(button.disabled, false);
  assert.equal(p.nodes.error.textContent, 'Could not save.');
  p.refresh();
  await p.ready();
  assert.equal(p.nodes.error.textContent, 'Could not save.', 'polling preserves action errors');
});
test('refreshing during an end-session action keeps the same control busy until acknowledgement', async () => {
  const p = page('popup');
  await p.ready();
  p.state.access = { x: accessState('x', { remainingMs: 60000 }) };
  p.change();
  await p.ready();
  const button = p.nodes['access-sites'].children[0].children[1],
    release = p.holdMessage('access-end');
  const ending = button.fire('click');
  assert.equal(button.disabled, true);
  p.refresh();
  await p.ready();
  assert.equal(p.nodes['access-sites'].children[0].children[1], button);
  assert.equal(button.disabled, true);
  assert.equal(button.textContent, 'End session');
  release();
  await ending;
  assert.equal(button.disabled, false);
  assert.equal(button.textContent, 'Request access');
});
test('idle popup does not poll snapshots when no countdown is running', async () => {
  const p = page('popup');
  await p.ready();
  assert.equal(p.messages.length, 1);
  for (let tick = 0; tick < 5; tick++) {
    p.timer(1000);
    await p.ready();
  }
  assert.equal(p.messages.length, 1);
});
test('popup ticks running countdowns locally and refreshes when a session expires or the date rolls over', async () => {
  let now = new Date().setHours(23, 59, 55, 0);
  const p = page('popup', {}, false, { now: () => now });
  await p.ready();
  p.state.access = { x: accessState('x', { remainingMs: 3000, expiresAt: now + 3000 }) };
  p.change();
  await p.ready();
  const initialMessages = p.messages.length;
  const status = p.nodes['access-sites'].children[0].children[0].children[1];
  assert.equal(status.textContent, '0:03 left');
  now += 1000;
  p.timer(1000);
  await p.ready();
  assert.equal(status.textContent, '0:02 left');
  assert.equal(p.messages.length, initialMessages);
  now += 2000;
  p.state.access = { x: accessState('x') };
  p.timer(1000);
  await p.ready();
  assert.equal(p.messages.length, initialMessages + 1);
  assert.equal(status.textContent, 'Blocked');
  now += 3000;
  p.timer(1000);
  await p.ready();
  assert.equal(p.messages.length, initialMessages + 2);
});
test('popup retries on tick after a failed snapshot and refreshes when becoming visible', async () => {
  const p = page('popup');
  await p.ready();
  p.state.rejections.set('snapshot', new Error('Worker disconnected.'));
  p.refresh();
  await p.ready();
  assert.equal(p.nodes.error.textContent, 'Worker disconnected.');
  const afterFailure = p.messages.length;
  p.state.rejections.delete('snapshot');
  p.visible(false);
  p.timer(1000);
  await p.ready();
  assert.equal(p.messages.length, afterFailure);
  p.visible(true);
  await p.ready();
  assert.equal(p.messages.length, afterFailure + 1);
  assert.equal(p.nodes.error.hidden, true);
  p.state.rejections.set('snapshot', new Error('Worker disconnected.'));
  p.refresh();
  await p.ready();
  const afterSecondFailure = p.messages.length;
  p.state.rejections.delete('snapshot');
  p.timer(1000);
  await p.ready();
  assert.equal(p.messages.length, afterSecondFailure + 1);
  assert.equal(p.nodes.error.hidden, true);
});
test('popup coalesces storage changes received during an in-flight snapshot into one follow-up refresh', async () => {
  const today = Core.localDate();
  let snapshotCalls = 0;
  const p = page('popup', {}, false, {
    forward(message) {
      if (message.type !== 'snapshot') return { ok: true };
      snapshotCalls++;
      return {
        ok: true,
        date: today,
        day: { x: { createSec: snapshotCalls <= 2 ? 60 : 180 } },
        settings: Core.settingsSnapshot(Core.DEFAULT_SETTINGS),
        access: { x: accessState('x', snapshotCalls <= 2 ? {} : { remainingMs: 60000 }) },
        websiteTimeEnabled: false
      };
    }
  });
  await p.ready();
  assert.equal(p.messages.length, 1);
  assert.equal(p.nodes['create-min'].textContent, '1.0m');
  const release = p.holdMessage('snapshot');
  p.change();
  assert.equal(p.messages.length, 2);
  p.change();
  p.change();
  assert.equal(p.messages.length, 2);
  release();
  await p.ready();
  assert.equal(p.messages.length, 3);
  assert.equal(p.nodes['create-min'].textContent, '3.0m');
  assert.equal(p.nodes['access-sites'].children[0].children[0].children[1].textContent, '1:00 left · paused');
});
