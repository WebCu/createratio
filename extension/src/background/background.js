'use strict';
const extensionAPI = globalThis.browser || globalThis.chrome;
if (typeof importScripts === 'function')
  importScripts(
    'sites.js',
    'core.js',
    'messages.js',
    'message-contracts.js',
    'site-access.js',
    'blocker.js',
    'history.js',
    'web-time.js',
    'updates.js'
  );

let queue = Promise.resolve();
let drainWrites = Promise.resolve();
function serialized(task) {
  const next = queue.then(task);
  queue = next.catch(() => {});
  return next;
}
const contracts = MessageContracts.create(Core, extensionAPI.runtime, Sites);
const history = ActivityHistory.create(extensionAPI.storage.local, Core);
const websiteTime = WebTime.create(extensionAPI, serialized, Core, history);
const updates = ExtensionUpdates.create(extensionAPI, serialized, async () => {
  await websiteTime.tick();
  await SiteAccess.reconcile();
});
SiteAccess.setBeforeNavigate(drainTracker);
async function badge(day) {
  const value = Core.score(Core.aggregate(day));
  await Promise.all([
    extensionAPI.action.setBadgeText({ text: Core.badgeText(value) }),
    extensionAPI.action.setBadgeBackgroundColor({ color: Core.scoreColor(value) }),
    extensionAPI.action.setTitle({ title: `CreateRatio - today's score: ${value.toFixed(2)}` })
  ]);
}
function nextLocalMidnight(now = Date.now()) {
  const clock = new Date(now);
  return new Date(clock.getFullYear(), clock.getMonth(), clock.getDate() + 1).getTime();
}
async function scheduleDailyBadge(now = Date.now()) {
  const midnight = nextLocalMidnight(now);
  const existing = await extensionAPI.alarms.get('daily-badge');
  if (existing?.scheduledTime === midnight && existing.periodInMinutes == null) return false;
  await extensionAPI.alarms.create('daily-badge', { when: midnight });
  return true;
}
async function snapshot() {
  await history.prepare();
  const access = await SiteAccess.reconcile();
  const now = Date.now();
  const date = Core.localDate(new Date(now));
  const stored = /** @type {StoredData} */ (
    await extensionAPI.storage.local.get([date, 'settings', '_historyGeneration'])
  );
  const day = Core.creationDayFromStored(stored[date]);
  await badge(day);
  await scheduleDailyBadge(now);
  return {
    ok: true,
    generation: stored._historyGeneration ?? null,
    date,
    day,
    settings: Core.settingsSnapshot(stored.settings),
    access,
    websiteTimeEnabled: websiteTime.enabled
  };
}
async function recordPacket(message, sender, access, batch) {
  if (message?.type !== 'ingest') throw MessageContracts.refuse('Invalid activity packet');
  if (!contracts.creationSender(message, sender)) throw MessageContracts.refuse('Unsupported sender');
  await history.prepare();
  const preferences = /** @type {StoredData} */ (
    await extensionAPI.storage.local.get(['settings', '_historyGeneration'])
  );
  if (!contracts.inHistoryGeneration(message, batch ? batch.generation : preferences._historyGeneration)) return;
  if (!Core.trackingEnabled(message.site, preferences.settings)) return;
  const delivery = contracts.deliveryPacketFromMessage(message);
  if (batch) {
    if (batch.receipts.has(delivery.id)) return;
    batch.receipts.add(delivery.id);
  }
  const packet = await SiteAccess.creationPacket(delivery, access || (await SiteAccess.reconcile()));
  if (!batch) {
    const current = /** @type {{ _historyGeneration?: string | null }} */ (
      await extensionAPI.storage.local.get('_historyGeneration')
    );
    if (!contracts.inHistoryGeneration(message, current._historyGeneration)) return;
  }
  if (packet.segments.length || packet.actions.length) await history.recordCreation(packet);
}
async function ingest(message, sender) {
  await recordPacket(message, sender);
  return snapshot();
}
async function packetBatch() {
  await history.prepare();
  const stored = /** @type {{ _historyGeneration?: string | null, _receipts?: string[] }} */ (
    await extensionAPI.storage.local.get(['_historyGeneration', '_receipts'])
  );
  return { generation: stored._historyGeneration ?? null, receipts: new Set(stored._receipts || []) };
}
async function drainTracker(tab) {
  const batch = await packetBatch();
  let timer, response;
  try {
    response = await Promise.race([
      extensionAPI.tabs.sendMessage(tab.id, { type: 'drain-tracker' }, { frameId: 0 }),
      new Promise(resolve => {
        timer = setTimeout(resolve, 300);
      })
    ]);
  } catch (_) {
    return;
  } finally {
    clearTimeout(timer);
  }
  if (!Array.isArray(response?.packets) || response.packets.length > Core.DELIVERY_LIMITS.maxPackets) return;
  const site = SiteAccess.siteForURL(tab.url);
  const sender = { id: extensionAPI.runtime.id, tab: { id: tab.id }, frameId: 0, url: new URL(tab.url).origin + '/' };
  const write = drainWrites.then(async () => {
    for (const packet of response.packets) {
      if (batch.receipts.has(packet?.id)) continue;
      try {
        await recordPacket(packet, sender, { [site]: { enabled: false } }, batch);
      } catch (error) {
        if (!error.expected) console.warn('CreateRatio: unable to save drained activity.', error.message);
      }
    }
  });
  drainWrites = write.catch(() => {});
  await write;
}
async function readHistory(message, sender) {
  contracts.history(message, sender);
  return { ok: true, days: await history.read(message.kind, message.range) };
}
async function clearHistory(sender) {
  contracts.preferencesSender(sender);
  try {
    await history.clear(crypto.randomUUID());
  } catch (error) {
    await websiteTime.start(true).catch(() => {});
    throw error;
  }
  await websiteTime.start(true);
  return snapshot();
}
async function handle(message, sender) {
  contracts.read(message, sender);
  if (message.type.startsWith('access-')) return SiteAccess.handle(message, sender);
  switch (message.type) {
    case 'ingest':
      return ingest(message, sender);
    case 'snapshot':
      return snapshot();
    case 'history':
      return readHistory(message, sender);
    case 'clear-history':
      return clearHistory(sender);
    case 'tracking':
      await SiteAccess.handle(message, sender);
      return snapshot();
    case 'scroll-friction-setting': {
      contracts.preferences(message, sender);
      const stored = /** @type {StoredData} */ (await extensionAPI.storage.local.get('settings'));
      await extensionAPI.storage.local.set({
        settings: {
          ...stored.settings,
          scrollFrictionEnabled: message.enabled,
          scrollFrictionStrength: message.strength ?? Core.settingsSnapshot(stored.settings).scrollFrictionStrength
        }
      });
      return snapshot();
    }
    case 'website-time-setting':
      contracts.preferences(message, sender);
      return websiteTime.setEnabled(message.enabled);
    default:
      throw MessageContracts.refuse('Unknown message');
  }
}
extensionAPI.runtime.onMessage.addListener((message, sender, respond) => {
  const task =
    message?.type === 'update-apply'
      ? Promise.resolve().then(async () => {
          contracts.read(message, sender);
          contracts.updateSender(sender);
          return { ok: true, ...(await updates.attempt(true)) };
        })
      : serialized(() => handle(message, sender));
  task.then(respond, error => {
    if (!error.expected) console.error('CreateRatio:', error);
    respond({
      ok: false,
      error: error.message,
      ...(message?.type === 'ingest' && error.expected ? { retryable: false } : {})
    });
  });
  return true;
});
async function initialize() {
  if (extensionAPI.storage.local.setAccessLevel) {
    await extensionAPI.storage.local.setAccessLevel({ accessLevel: 'TRUSTED_CONTEXTS' });
  }
  await SiteAccess.reconcile(true);
  await websiteTime.start();
  await snapshot();
}
extensionAPI.runtime.onInstalled.addListener(details => {
  updates.installed(details, serialized(initialize)).catch(console.error);
});
extensionAPI.runtime.onStartup.addListener(() => {
  serialized(initialize).catch(console.error);
});
extensionAPI.alarms.onAlarm.addListener(alarm => {
  if (alarm.name === 'extension-update') void updates.attempt().catch(console.error);
  if (alarm.name === 'daily-badge') serialized(snapshot).catch(console.error);
  if (alarm.name === 'website-time') serialized(() => websiteTime.tick(alarm)).catch(console.error);
  if (alarm.name.startsWith('access-')) serialized(() => SiteAccess.reconcile()).catch(console.error);
});
extensionAPI.storage.onChanged.addListener((changes, area) => {
  const relevant = Object.fromEntries(
    Object.entries(changes).filter(([key]) => ['settings', '_access', '_historyGeneration'].includes(key))
  );
  if (!RuntimeMessages.shouldRefresh(relevant, area)) return;
  const patterns = extensionAPI.runtime.getManifest().content_scripts.flatMap(entry => entry.matches);
  if (!patterns.length) return;
  void extensionAPI.tabs
    .query({ url: [...new Set(patterns)] })
    .then(tabs =>
      Promise.all(tabs.map(tab => extensionAPI.tabs.sendMessage(tab.id, { type: 'refresh' }).catch(() => {})))
    )
    .catch(console.error);
});
const refreshAccess = () => {
  serialized(() => SiteAccess.reconcile()).catch(console.error);
};
extensionAPI.tabs.onActivated?.addListener(refreshAccess);
extensionAPI.tabs.onRemoved?.addListener(refreshAccess);
extensionAPI.tabs.onUpdated?.addListener((_, change) => {
  if (change.url || change.status) refreshAccess();
});
extensionAPI.windows.onFocusChanged.addListener(refreshAccess);
serialized(async () => {
  await history.prepare();
  await SiteAccess.reconcile(true);
  await websiteTime.start();
  const now = Date.now();
  if (await scheduleDailyBadge(now)) {
    const date = Core.localDate(new Date(now));
    const stored = /** @type {StoredData} */ (await extensionAPI.storage.local.get(date));
    await badge(Core.creationDayFromStored(stored[date]));
  }
})
  .then(() => updates.start())
  .catch(console.error);
