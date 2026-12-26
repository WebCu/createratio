const { test } = require('node:test');
const assert = require('node:assert/strict');
const { typeCheck } = require('./type-probe.js');

test('value types accept local dates, guarded values and duration conversions', t => {
  const result = typeCheck(t, {
    'valid.js': [
      '/** @type {TimeSegment} */',
      "const segment = { date: Core.localDate(), mode: 'create', sec: Core.secondsFromMilliseconds(Core.asMilliseconds(1000)) };",
      '/** @param {unknown} value */',
      'function guarded(value) {',
      '  if (Core.validLocalDate(value)) {',
      '    /** @type {SiteActionEntry} */',
      "    const action = { date: value, action: 'posts' };",
      '  }',
      '  if (Core.validAccessMinutes(value)) {',
      '    /** @type {Minutes} */',
      '    const minutes = value;',
      '  }',
      '}',
      '/** @type {Milliseconds[]} */',
      'const milliseconds = [Core.millisecondsFromMinutes(Core.asMinutes(5)), Core.asMilliseconds(0)];',
      '/** @type {Seconds[]} */',
      'const seconds = [Core.asSeconds(0), Core.secondsFromMinutes(Core.DEFAULT_SETTINGS.waitMinutes)];',
      '/** @type {Minutes[]} */',
      'const minutes = [Core.DEFAULT_SETTINGS.accessMinutes, Core.ACCESS_LIMITS.maxMinutes, Core.minutesFromMilliseconds(Core.asMilliseconds(60000)), Core.minutesFromSeconds(segment.sec)];',
      '/** @type {{ date: LocalDate, sec: Seconds }[]} */',
      'const parts = Core.splitInterval(Core.asEpochTime(0), Core.asEpochTime(1000));',
      ''
    ].join('\n')
  });
  assert.equal(result.status, 0, result.stdout);
});

test('value types reject raw dates, unguarded values and mixed duration units', t => {
  const result = typeCheck(t, {
    'invalid.js': [
      '/** @type {TimeSegment} */',
      "const segment = { date: '2026-11-22', mode: 'create', sec: Core.secondsFromMilliseconds(Core.asMilliseconds(1000)) };",
      '/** @param {AccessStatus} status */',
      'function mixed(status) { status.remainingMs = status.waitSeconds; }',
      '/** @param {string} value */',
      'function unguarded(value) {',
      '  /** @type {LocalDate} */',
      '  const date = value;',
      '}',
      '/** @type {Seconds} */',
      'const seconds = 1;',
      ''
    ].join('\n')
  });
  assert.notEqual(result.status, 0);
  assert.match(
    result.stdout,
    /invalid\.js\(2,\d+\): error TS2322: Type 'string' is not assignable to type 'LocalDate'/
  );
  assert.match(
    result.stdout,
    /invalid\.js\(4,\d+\): error TS2322: Type 'Seconds' is not assignable to type 'Milliseconds'/
  );
  assert.match(
    result.stdout,
    /invalid\.js\(8,\d+\): error TS2322: Type 'string' is not assignable to type 'LocalDate'/
  );
  assert.match(result.stdout, /invalid\.js\(11,\d+\): error TS2322: Type 'number' is not assignable to type 'Seconds'/);
});

test('access minutes enter only through the guard and still count as minutes', t => {
  const accepted = typeCheck(t, {
    'accepted.js': [
      '/** @param {unknown} value */',
      'function guarded(value) {',
      '  if (!Core.validAccessMinutes(value)) return;',
      '  /** @type {AccessMinutes} */',
      '  const preference = value;',
      '  /** @type {Minutes} */',
      '  const minutes = preference;',
      '}',
      '/** @type {AccessMinutes[]} */',
      'const preferences = [Core.DEFAULT_SETTINGS.accessMinutes, Core.DEFAULT_SETTINGS.waitMinutes, Core.ACCESS_LIMITS.minMinutes, Core.ACCESS_LIMITS.maxMinutes];',
      ''
    ].join('\n')
  });
  assert.equal(accepted.status, 0, accepted.stdout);
  const rejected = typeCheck(t, {
    'rejected.js': [
      '/** @type {AccessMinutes} */',
      'const fromMinutes = Core.minutesFromMilliseconds(Core.asMilliseconds(90000));',
      '/** @type {AccessMinutes} */',
      'const fromNumber = 5;',
      '/** @type {AccessMinutes} */',
      'const fromCast = Core.asMinutes(5);',
      ''
    ].join('\n')
  });
  assert.notEqual(rejected.status, 0);
  for (const [line, source] of [
    [2, 'Minutes'],
    [4, 'number'],
    [6, 'Minutes']
  ])
    assert.match(
      rejected.stdout,
      new RegExp(
        `rejected\\.js\\(${line},\\d+\\): error TS2322: Type '${source}' is not assignable to type 'AccessMinutes'`
      )
    );
});

test('access sessions start only from access minutes', t => {
  const result = typeCheck(t, {
    'sessions.js': [
      'const now = Core.asEpochTime(Date.now());',
      'const minutes = Core.minutesFromMilliseconds(Core.asMilliseconds(90000));',
      'SiteAccessModel.confirmRequest(null, minutes, now);',
      '/** @param {AccessStatus} status */',
      'function session(status) { status.sessionMinutes = minutes; }',
      '/** @param {Parameters<typeof SiteAccessModel.reconcileSiteAccess>[1]} facts */',
      'function refill(facts) { facts.accessMinutes = minutes; }',
      'SiteAccessModel.confirmRequest(null, Core.DEFAULT_SETTINGS.accessMinutes, now);',
      '/** @param {ReplyAccess} reply */',
      'function fromReply(reply) { SiteAccessModel.confirmRequest(null, reply.sessionMinutes, now); }',
      ''
    ].join('\n')
  });
  assert.notEqual(result.status, 0);
  for (const line of [3, 5, 7, 10])
    assert.match(
      result.stdout,
      new RegExp(`sessions\\.js\\(${line},\\d+\\): error TS\\d+: .*'Minutes' is not assignable to .*'AccessMinutes'`)
    );
  assert.doesNotMatch(result.stdout, /sessions\.js\(8,/);
});

test('clock types accept same-clock arithmetic and explicit clock conversion', t => {
  const result = typeCheck(t, {
    'clocks.js': [
      'const epochNow = Core.asEpochTime(Date.now());',
      'const pageNow = Core.asPageTime(performance.now());',
      '/** @type {EpochTime} */',
      'const later = Core.timeAfter(epochNow, Core.asMilliseconds(1000));',
      '/** @type {PageTime} */',
      'const pageLater = Core.timeAfter(pageNow, Core.asMilliseconds(1000));',
      '/** @type {Milliseconds[]} */',
      'const gaps = [Core.millisecondsBetween(epochNow, later), Core.millisecondsBetween(pageNow, pageLater)];',
      'const pageOrigin = Core.pageOriginFromClocks(epochNow, pageNow);',
      '/** @type {EpochTime} */',
      'const converted = Core.epochTimeFromPageTime(pageLater, pageOrigin);',
      '/** @type {EpochTime[]} */',
      'const sentinels = [Core.asEpochTime(0), Core.asEpochTime(Number.MAX_SAFE_INTEGER)];',
      ''
    ].join('\n')
  });
  assert.equal(result.status, 0, result.stdout);
});

test('clock types reject mixed clocks, durations and raw numbers', t => {
  const result = typeCheck(t, {
    'mixed.js': [
      'const epochNow = Core.asEpochTime(Date.now());',
      'const pageNow = Core.asPageTime(performance.now());',
      '/** @type {EpochTime} */',
      'const fromPage = pageNow;',
      '/** @type {EpochTime} */',
      'const fromNumber = 1;',
      '/** @type {EpochTime} */',
      'const fromDuration = Core.asMilliseconds(1);',
      'Core.millisecondsBetween(epochNow, pageNow);',
      'Core.timeAfter(epochNow, 1000);',
      'Core.epochTimeFromPageTime(epochNow, epochNow);',
      '/** @type {EpochTime} */',
      'const pageResult = Core.timeAfter(pageNow, Core.asMilliseconds(1));',
      ''
    ].join('\n')
  });
  assert.notEqual(result.status, 0);
  for (const [line, pattern] of [
    [4, "Type 'PageTime' is not assignable to type 'EpochTime'"],
    [6, "Type 'number' is not assignable to type 'EpochTime'"],
    [8, "Type 'Milliseconds' is not assignable to type 'EpochTime'"],
    [9, "Argument of type 'PageTime' is not assignable to parameter of type 'EpochTime'"],
    [10, "Argument of type 'number' is not assignable to parameter of type 'Milliseconds'"],
    [11, "Argument of type 'EpochTime' is not assignable to parameter of type 'PageTime'"],
    [13, "Type 'PageTime' is not assignable to type 'EpochTime'"]
  ])
    assert.match(result.stdout, new RegExp(`mixed\\.js\\(${line},\\d+\\): error TS\\d+: ${pattern}`));
});

test('access and history records require epoch times', t => {
  const result = typeCheck(t, {
    'records.js': [
      '/** @param {AccessStatus} status */',
      'function pageClock(status) { status.expiresAt = Core.asPageTime(performance.now()); }',
      '/** @param {AccessStatus} status */',
      'function rawReady(status) { status.readyAt = 1; }',
      '/** @type {SavedIntention} */',
      "const intention = { site: 'x', reason: 'r', requestedAt: 1 };",
      '/** @type {SiteActionEntry} */',
      "const action = { date: Core.localDate(), action: 'posts', at: Core.asPageTime(performance.now()) };",
      'SiteAccessModel.requestAccess(null, Core.asMilliseconds(1), 1);',
      'SiteAccessModel.confirmRequest(null, Core.DEFAULT_SETTINGS.accessMinutes, Core.asPageTime(performance.now()));',
      '/** @type {TimeSegment} */',
      "const segment = { date: Core.localDate(), mode: 'create', sec: Core.asSeconds(1), start: Core.asPageTime(performance.now()) };",
      ''
    ].join('\n')
  });
  assert.notEqual(result.status, 0);
  for (const [line, source] of [
    [2, 'PageTime'],
    [4, 'number'],
    [6, 'number'],
    [8, 'PageTime'],
    [9, 'number'],
    [10, 'PageTime'],
    [12, 'PageTime']
  ])
    assert.match(
      result.stdout,
      new RegExp(
        `records\\.js\\(${line},\\d+\\): error TS\\d+: .*'${source}' is not assignable to (parameter of )?type 'EpochTime'`
      )
    );
});

test('tracker helpers keep page time and epoch time on their own side', t => {
  const accepted = typeCheck(t, {
    'helpers.js': [
      'const pageNow = Core.asPageTime(performance.now());',
      "Core.activeMilliseconds({ start: pageNow, end: pageNow, lastInput: pageNow, visible: true, focused: true, mode: 'create' });",
      'Core.splitInterval(Core.asEpochTime(Date.now()), Core.asEpochTime(Date.now()));',
      '/** @type {Milliseconds} */',
      'const duration = Core.millisecondsFromSeconds(Core.asSeconds(1));',
      ''
    ].join('\n')
  });
  assert.equal(accepted.status, 0, accepted.stdout);
  const rejected = typeCheck(t, {
    'helpers.js': [
      'const epochNow = Core.asEpochTime(Date.now());',
      "Core.activeMilliseconds({ start: epochNow, end: epochNow, lastInput: epochNow, visible: true, focused: true, mode: 'create' });",
      'Core.splitInterval(Core.asPageTime(performance.now()), Core.asPageTime(performance.now()));',
      'Core.millisecondsFromSeconds(Core.asMilliseconds(1));',
      ''
    ].join('\n')
  });
  assert.notEqual(rejected.status, 0);
  for (const [line, pattern] of [
    [2, "Type 'EpochTime' is not assignable to type 'PageTime'"],
    [3, "Argument of type 'PageTime' is not assignable to parameter of type 'EpochTime'"],
    [4, "Argument of type 'Milliseconds' is not assignable to parameter of type 'Seconds'"]
  ])
    assert.match(rejected.stdout, new RegExp(`helpers\\.js\\(${line},\\d+\\): error TS\\d+: ${pattern}`));
});

test('duration converters reject mismatched source units and raw numbers', t => {
  const result = typeCheck(t, {
    'converters.js': [
      'const seconds = Core.asSeconds(1);',
      'const milliseconds = Core.asMilliseconds(1000);',
      'Core.millisecondsFromMinutes(seconds);',
      'Core.minutesFromSeconds(milliseconds);',
      'Core.secondsFromMilliseconds(seconds);',
      'Core.minutesFromMilliseconds(seconds);',
      'Core.secondsFromMinutes(seconds);',
      'Core.millisecondsFromMinutes(1);',
      'Core.minutesFromSeconds(1);',
      'Core.secondsFromMilliseconds(1);',
      'Core.minutesFromMilliseconds(1);',
      'Core.secondsFromMinutes(1);',
      "Core.asMilliseconds('1000');",
      'Core.asSeconds({});',
      'Core.asMinutes(true);',
      ''
    ].join('\n')
  });
  assert.notEqual(result.status, 0);
  for (const [line, source, target] of [
    [3, 'Seconds', 'Minutes'],
    [4, 'Milliseconds', 'Seconds'],
    [5, 'Seconds', 'Milliseconds'],
    [6, 'Seconds', 'Milliseconds'],
    [7, 'Seconds', 'Minutes'],
    [8, 'number', 'Minutes'],
    [9, 'number', 'Seconds'],
    [10, 'number', 'Milliseconds'],
    [11, 'number', 'Milliseconds'],
    [12, 'number', 'Minutes'],
    [13, 'string', 'number'],
    [14, '{}', 'number'],
    [15, 'boolean', 'number']
  ])
    assert.match(
      result.stdout,
      new RegExp(
        `converters\\.js\\(${line},\\d+\\): error TS2345: Argument of type '${source}' is not assignable to parameter of type '${target}'`
      )
    );
});

test('vetted site IDs come from the catalog and other site IDs only through the guard', t => {
  const accepted = typeCheck(t, {
    'accepted.js': [
      '/** @param {unknown} value */',
      'function guarded(value) {',
      '  if (!Sites.validSiteId(value)) return;',
      '  /** @type {SiteId} */',
      '  const site = value;',
      '}',
      '/** @type {VettedSiteId[]} */',
      'const vetted = [Sites.sites[0].id, Core.SITES[0].id];',
      '/** @type {SiteId[]} */',
      'const sites = [...vetted, ...Core.recordedSites({})];',
      ''
    ].join('\n')
  });
  assert.equal(accepted.status, 0, accepted.stdout);
  const rejected = typeCheck(t, {
    'rejected.js': [
      '/** @param {unknown} value */',
      'function recordedOnly(value) {',
      '  if (!Sites.validSiteId(value)) return;',
      '  /** @type {VettedSiteId} */',
      '  const vetted = value;',
      '}',
      '/** @type {SiteId} */',
      "const fromString = 'x';",
      '/** @type {VettedSiteId} */',
      "const fromLiteral = 'x';",
      '/** @type {number[]} */',
      'const notNumbers = [Sites.sites[0].id, Core.SITES[0].id];',
      ''
    ].join('\n')
  });
  assert.notEqual(rejected.status, 0);
  for (const [line, source, target] of [
    [5, 'SiteId', 'VettedSiteId'],
    [8, 'string', 'SiteId'],
    [10, 'string', 'VettedSiteId'],
    [12, 'VettedSiteId', 'number']
  ])
    assert.match(
      rejected.stdout,
      new RegExp(
        `rejected\\.js\\(${line},\\d+\\): error TS2322: Type '${source}' is not assignable to type '${target}'`
      )
    );
});

test('the vetted guard and catalog lookups return vetted site IDs and typed site integrations', t => {
  const accepted = typeCheck(t, {
    'accepted.js': [
      '/** @param {unknown} value */',
      'function guarded(value) {',
      '  if (!Sites.validVettedSiteId(value)) return;',
      '  /** @type {VettedSiteId} */',
      '  const site = value;',
      '}',
      "const integration = Sites.forURL('https://x.com/');",
      '/** @type {VettedSiteId[]} */',
      "const located = [integration ? integration.id : Sites.sites[0].id, Sites.get('x')?.id ?? Sites.sites[0].id];",
      '/** @type {string | undefined} */',
      "const home = Sites.forAccessURL('https://x.com/')?.access?.home;",
      '/** @type {VettedSiteId | null} */',
      "const fromCore = Core.siteForURL('https://x.com/');",
      ''
    ].join('\n')
  });
  assert.equal(accepted.status, 0, accepted.stdout);
  const rejected = typeCheck(t, {
    'rejected.js': [
      '/** @type {number | undefined} */',
      "const notNumber = Sites.get('x')?.id;",
      '/** @type {number | undefined} */',
      "const homeNotNumber = Sites.forAccessURL('https://x.com/')?.access?.home;",
      "const missing = Sites.forURL('https://x.com/')?.missingField;",
      '/** @param {string} value */',
      'function unguarded(value) {',
      '  /** @type {VettedSiteId} */',
      '  const site = value;',
      '}',
      '/** @type {number | null} */',
      "const coreNotNumber = Core.siteForURL('https://x.com/');",
      ''
    ].join('\n')
  });
  assert.notEqual(rejected.status, 0);
  for (const [line, pattern] of [
    [2, "Type 'VettedSiteId' is not assignable to type 'number'"],
    [4, "Type 'string' is not assignable to type 'number'"],
    [5, "Property 'missingField' does not exist on type 'SiteIntegration'"],
    [9, "Type 'string' is not assignable to type 'VettedSiteId'"],
    [12, "Type 'VettedSiteId' is not assignable to type 'number'"]
  ])
    assert.match(rejected.stdout, new RegExp(`rejected\\.js\\(${line},\\d+\\): error TS\\d+: ${pattern}`));
});

test('access records, saved intentions and gate URLs require branded site IDs', t => {
  const result = typeCheck(t, {
    'records.js': [
      '/** @param {AccessStatus} status @param {SiteId} site */',
      'function stale(status, site) { status.site = site; }',
      '/** @type {SavedIntention} */',
      "const intention = { site: 'x', reason: 'r', requestedAt: Core.asEpochTime(1) };",
      '/** @param {SiteId} site */',
      'function gate(site) { return SiteAccess.gateURL(site); }',
      '/** @type {VettedSiteId | null} */',
      "const located = SiteAccess.siteForURL('https://x.com/');",
      '/** @type {SiteId[]} */',
      'const recorded = Core.recordedSites({});',
      ''
    ].join('\n')
  });
  assert.notEqual(result.status, 0);
  for (const [line, source, target] of [
    [2, 'SiteId', 'VettedSiteId'],
    [4, 'string', 'SiteId'],
    [6, 'SiteId', 'VettedSiteId']
  ])
    assert.match(
      result.stdout,
      new RegExp(
        `records\\.js\\(${line},\\d+\\): error TS\\d+: .*'${source}' is not assignable to (parameter of )?type '${target}'`
      )
    );
  assert.doesNotMatch(result.stdout, /records\.js\((8|10),/);
});

test('website domains enter only through the guard and stay apart from site IDs', t => {
  const accepted = typeCheck(t, {
    'accepted.js': [
      '/** @param {unknown} value */',
      'function guarded(value) {',
      '  if (!WebTime.validWebsiteDomain(value)) return;',
      '  /** @type {WebsiteDomain} */',
      '  const domain = value;',
      '  /** @type {string} */',
      '  const text = domain;',
      '}',
      '/** @type {WebsiteDomain | null} */',
      "const located = WebTime.domainForURL('https://example.com/');",
      ''
    ].join('\n')
  });
  assert.equal(accepted.status, 0, accepted.stdout);
  const rejected = typeCheck(t, {
    'rejected.js': [
      '/** @type {WebsiteDomain} */',
      "const fromString = 'example.com';",
      '/** @param {SiteId} site @param {WebsiteDomain} domain */',
      'function mixed(site, domain) {',
      '  /** @type {WebsiteDomain} */',
      '  const fromSite = site;',
      '  /** @type {SiteId} */',
      '  const toSite = domain;',
      '}',
      '/** @type {number | null} */',
      "const notNumber = WebTime.domainForURL('https://example.com/');",
      "ActivityHistory.create(null, Core).recordWebsiteTime('example.com', [], 'website:1');",
      ''
    ].join('\n')
  });
  assert.notEqual(rejected.status, 0);
  for (const [line, source, target] of [
    [2, 'string', 'WebsiteDomain'],
    [6, 'SiteId', 'WebsiteDomain'],
    [8, 'WebsiteDomain', 'SiteId'],
    [11, 'WebsiteDomain', 'number'],
    [12, 'string', 'WebsiteDomain']
  ])
    assert.match(
      rejected.stdout,
      new RegExp(
        `rejected\\.js\\(${line},\\d+\\): error TS\\d+: .*'${source}' is not assignable to (parameter of )?type '${target}'`
      )
    );
});

test('website time accepts only Core and a history that records website domains', t => {
  const accepted = typeCheck(t, {
    'accepted.js': [
      'const history = ActivityHistory.create(chrome.storage.local, Core);',
      'WebTime.create(chrome, task => task(), Core, history);',
      ''
    ].join('\n')
  });
  assert.equal(accepted.status, 0, accepted.stdout);
  const rejected = typeCheck(t, {
    'rejected.js': [
      'const history = ActivityHistory.create(chrome.storage.local, Core);',
      'const notCore = { DELIVERY_LIMITS: { receiptLimit: 512 } };',
      'WebTime.create(chrome, task => task(), notCore, history);',
      '/** @param {number} domain */',
      'async function recordNumber(domain) {}',
      'WebTime.create(chrome, task => task(), Core, { recordWebsiteTime: recordNumber });',
      ''
    ].join('\n')
  });
  assert.notEqual(rejected.status, 0);
  for (const [line, pattern] of [
    [3, "Argument of type '\\{ DELIVERY_LIMITS: \\{ receiptLimit: number; \\}; \\}' is not assignable to parameter"],
    [6, "Type '\\(domain: number\\) => Promise<void>' is not assignable to type '\\(domain: WebsiteDomain,"]
  ])
    assert.match(rejected.stdout, new RegExp(`rejected\\.js\\(${line},\\d+\\): error TS\\d+: .*${pattern}`));
});

test('intentions enter only as trimmed text through Core', t => {
  const accepted = typeCheck(t, {
    'accepted.js': [
      '/** @param {unknown} value */',
      'function guarded(value) {',
      '  if (!Core.validIntention(value)) return;',
      '  /** @type {Intention} */',
      '  const intention = value;',
      '  /** @type {string} */',
      '  const text = intention;',
      '}',
      '/** @type {Intention | null} */',
      "const typed = Core.intentionFromText('  Reply to a colleague, then leave.  ');",
      ''
    ].join('\n')
  });
  assert.equal(accepted.status, 0, accepted.stdout);
  const rejected = typeCheck(t, {
    'rejected.js': [
      '/** @type {Intention} */',
      "const fromString = 'Reply to a colleague, then leave.';",
      '/** @type {number | null} */',
      "const notNumber = Core.intentionFromText('Reply to a colleague, then leave.');",
      ''
    ].join('\n')
  });
  assert.notEqual(rejected.status, 0);
  for (const [line, pattern] of [
    [2, "Type 'string' is not assignable to type 'Intention'"],
    [4, "is not assignable to type 'number'"]
  ])
    assert.match(rejected.stdout, new RegExp(`rejected\\.js\\(${line},\\d+\\): error TS\\d+: .*${pattern}`));
});

test('creation stats, scores and daily targets enter only through Core', t => {
  const accepted = typeCheck(t, {
    'accepted.js': [
      '/** @type {CreationStats[]} */',
      'const stats = [Core.emptyStats(), Core.statsSnapshot({ consumeSec: 60 }), Core.aggregate({})];',
      '/** @type {CreationScore} */',
      'const score = Core.score(stats[0]);',
      '/** @type {number} */',
      'const plain = score;',
      '/** @param {unknown} value */',
      'function guarded(value) {',
      '  if (!Core.validDailyTarget(value)) return;',
      '  /** @type {DailyTarget} */',
      '  const target = value;',
      '}',
      '/** @type {DailyTarget} */',
      'const target = Core.dailyTarget({});',
      '/** @type {boolean} */',
      'const above = Core.aboveDailyTarget(score, target);',
      '/** @type {string[]} */',
      'const shown = [Core.scoreColor(score), Core.scoreBand(score), Core.badgeText(score)];',
      ''
    ].join('\n')
  });
  assert.equal(accepted.status, 0, accepted.stdout);
  const rejected = typeCheck(t, {
    'rejected.js': [
      '/** @type {CreationScore} */',
      'const fromNumber = 1;',
      '/** @type {DailyTarget} */',
      'const targetFromNumber = 1;',
      '/** @type {CreationStats} */',
      'const fromLiteral = { consumeSec: Core.asSeconds(0), createSec: Core.asSeconds(0), posts: 0, replies: 0, comments: 0, likes: 0, bookmarks: 0, quotes: 0, reposts: 0 };',
      'const color = Core.scoreColor(0.5);',
      'const mixed = Core.aboveDailyTarget(Core.dailyTarget({}), Core.dailyTarget({}));',
      '/** @type {string} */',
      'const notString = Core.score(Core.emptyStats());',
      ''
    ].join('\n')
  });
  assert.notEqual(rejected.status, 0);
  for (const [line, pattern] of [
    [2, "Type 'number' is not assignable to type 'CreationScore'"],
    [4, "Type 'number' is not assignable to type 'DailyTarget'"],
    [6, "is not assignable to type 'CreationStats'"],
    [7, "Argument of type 'number' is not assignable to parameter of type 'CreationScore'"],
    [8, "Argument of type 'DailyTarget' is not assignable to parameter of type 'CreationScore'"],
    [10, "Type 'CreationScore' is not assignable to type 'string'"]
  ])
    assert.match(rejected.stdout, new RegExp(`rejected\\.js\\(${line},\\d+\\): error TS\\d+: .*${pattern}`));
});

test('creation stats keep creating and consuming time as Seconds and actions as counts', t => {
  const accepted = typeCheck(t, {
    'accepted.js': [
      'const stats = Core.aggregate({});',
      '/** @type {Seconds[]} */',
      'const seconds = [stats.createSec, stats.consumeSec];',
      '/** @type {Minutes} */',
      'const minutes = Core.minutesFromSeconds(stats.createSec);',
      '/** @type {number} */',
      'const posts = stats.posts;',
      ''
    ].join('\n')
  });
  assert.equal(accepted.status, 0, accepted.stdout);
  const rejected = typeCheck(t, {
    'rejected.js': [
      'const stats = Core.emptyStats();',
      '/** @type {Milliseconds} */',
      'const milliseconds = stats.consumeSec;',
      '/** @type {Seconds} */',
      'const fromCount = stats.posts;',
      'stats.createSec = 60;',
      ''
    ].join('\n')
  });
  assert.notEqual(rejected.status, 0);
  for (const [line, pattern] of [
    [3, "Type 'Seconds' is not assignable to type 'Milliseconds'"],
    [5, "Type 'number' is not assignable to type 'Seconds'"],
    [6, "Type 'number' is not assignable to type 'Seconds'"]
  ])
    assert.match(rejected.stdout, new RegExp(`rejected\\.js\\(${line},\\d+\\): error TS\\d+: .*${pattern}`));
});

test('a creation day enters only through Core and credits only Seconds to known modes', t => {
  const accepted = typeCheck(t, {
    'accepted.js': [
      '/** @type {CreationDay} */',
      "const day = Core.creationDayFromStored(JSON.parse('{}'));",
      '/** @type {Seconds | undefined} */',
      'const seconds = day.x.createSec;',
      '/** @type {CreationStats} */',
      'const total = Core.sumStats([day.x]);',
      '/** @type {Record<string, unknown>} */',
      "const credited = Core.creditCreationDay(day, 'x', [{ mode: 'create', sec: Core.asSeconds(1) }], [{ action: 'posts' }]);",
      ''
    ].join('\n')
  });
  assert.equal(accepted.status, 0, accepted.stdout);
  const rejected = typeCheck(t, {
    'rejected.js': [
      '/** @type {CreationDay} */',
      'const fromLiteral = { x: {} };',
      "Core.creditCreationDay({}, 'x', [{ mode: 'create', sec: Core.asMilliseconds(1000) }], []);",
      "Core.creditCreationDay({}, 'x', [{ mode: 'neutral', sec: Core.asSeconds(1) }], []);",
      '/** @type {Milliseconds} */',
      'const milliseconds = Core.creationDayFromStored({}).x.consumeSec;',
      '/** @type {CreationDay} */',
      'const total = Core.sumStats([]);',
      ''
    ].join('\n')
  });
  assert.notEqual(rejected.status, 0);
  for (const [line, pattern] of [
    [2, "is not assignable to type 'CreationDay'"],
    [3, "Type 'Milliseconds' is not assignable to type 'Seconds'"],
    [4, "Type '\"neutral\"' is not assignable to type 'SegmentMode'"],
    [6, "Type 'Seconds' is not assignable to type 'Milliseconds'"],
    [8, "is not assignable to type 'CreationDay'"]
  ])
    assert.match(rejected.stdout, new RegExp(`rejected\\.js\\(${line},\\d+\\): error TS\\d+: .*${pattern}`));
});

test('delivery packets reach history and access narrowing only through the contract check', t => {
  const accepted = typeCheck(t, {
    'accepted.js': [
      'const contracts = MessageContracts.create(Core, chrome.runtime, Sites);',
      'const history = ActivityHistory.create(null, Core);',
      '/** @param {IngestMessage} message */',
      'async function checked(message) {',
      '  /** @type {boolean} */',
      '  const current = contracts.inHistoryGeneration(message, null);',
      '  const packet = contracts.deliveryPacketFromMessage(message);',
      '  /** @type {DeliveryPacket} */',
      '  const narrowed = await SiteAccess.creationPacket(packet, {});',
      '  await history.recordCreation(narrowed);',
      '}',
      ''
    ].join('\n')
  });
  assert.equal(accepted.status, 0, accepted.stdout);
  const rejected = typeCheck(t, {
    'rejected.js': [
      'const contracts = MessageContracts.create(Core, chrome.runtime, Sites);',
      'const history = ActivityHistory.create(null, Core);',
      '/** @param {IngestMessage} message */',
      'async function unchecked(message) {',
      '  await history.recordCreation(message);',
      '  await SiteAccess.creationPacket(message, {});',
      '  /** @type {DeliveryPacket} */',
      "  const raw = { id: 'packet', site: 'x', segments: [], actions: [] };",
      '  /** @type {number} */',
      '  const notNumber = contracts.deliveryPacketFromMessage(message);',
      '}',
      ''
    ].join('\n')
  });
  assert.notEqual(rejected.status, 0);
  for (const [line, target] of [
    [5, 'DeliveryPacket'],
    [6, 'DeliveryPacket'],
    [8, 'DeliveryPacket'],
    [10, 'number']
  ])
    assert.match(
      rejected.stdout,
      new RegExp(
        `rejected\\.js\\(${line},\\d+\\): error TS\\d+: .*is not assignable to (parameter of )?type '${target}'`
      )
    );
});

test('scroll friction strengths enter only through the guard or the default setting', t => {
  const accepted = typeCheck(t, {
    'accepted.js': [
      '/** @param {unknown} value */',
      'function guarded(value) {',
      '  if (!Core.validScrollFrictionStrength(value)) return;',
      '  /** @type {ScrollFrictionStrength} */',
      '  const strength = value;',
      '  /** @type {number} */',
      '  const plain = strength;',
      '}',
      '/** @type {ScrollFrictionStrength[]} */',
      'const strengths = [Core.DEFAULT_SETTINGS.scrollFrictionStrength, Core.settingsSnapshot({}).scrollFrictionStrength];',
      '/** @param {ReplySettings} settings */',
      'function replied(settings) {',
      '  /** @type {ScrollFrictionStrength | undefined} */',
      '  const strength = settings.scrollFrictionStrength;',
      '}',
      ''
    ].join('\n')
  });
  assert.equal(accepted.status, 0, accepted.stdout);
  const rejected = typeCheck(t, {
    'rejected.js': [
      '/** @type {ScrollFrictionStrength} */',
      'const fromNumber = 50;',
      '/** @type {ScrollFrictionStrength} */',
      'const fromTarget = Core.DEFAULT_SETTINGS.dailyTarget;',
      ''
    ].join('\n')
  });
  assert.notEqual(rejected.status, 0);
  for (const [line, pattern] of [
    [2, "Type 'number' is not assignable to type 'ScrollFrictionStrength'"],
    [4, "Type 'DailyTarget' is not assignable to type 'ScrollFrictionStrength'"]
  ])
    assert.match(rejected.stdout, new RegExp(`rejected\\.js\\(${line},\\d+\\): error TS\\d+: .*${pattern}`));
});

test('stored settings stay unchecked until Core parses them into preferences', t => {
  const accepted = typeCheck(t, {
    'accepted.js': [
      '/** @param {StoredData} stored */',
      'function read(stored) {',
      '  /** @type {Preferences} */',
      '  const preferences = Core.settingsSnapshot(stored.settings);',
      '  /** @type {AccessMinutes[]} */',
      "  const minutes = [preferences.accessMinutes, preferences.waitMinutes, Core.siteSettings('x', stored.settings).waitMinutes];",
      '  /** @type {AccessMinutes | undefined} */',
      '  const override = preferences.siteOverrides?.x?.accessMinutes;',
      '  /** @type {DailyTarget} */',
      '  const target = preferences.dailyTarget;',
      '  /** @type {boolean[]} */',
      '  const choices = [preferences.allowAboveGoal, preferences.intentionHistoryEnabled, preferences.scrollFrictionEnabled];',
      '  /** @type {string[]} */',
      '  const tracked = preferences.trackedSites;',
      '  /** @type {StoredSettings} */',
      '  const saved = Core.updatePreferences(stored.settings, { accessMinutes: preferences.accessMinutes });',
      '}',
      "Core.settingsSnapshot('unreadable');",
      "Core.siteSettings('x', 12);",
      ''
    ].join('\n')
  });
  assert.equal(accepted.status, 0, accepted.stdout);
  const rejected = typeCheck(t, {
    'rejected.js': [
      '/** @param {StoredData} stored */',
      'function raw(stored) {',
      '  /** @type {AccessMinutes} */',
      '  const minutes = stored.settings.accessMinutes;',
      '  /** @type {DailyTarget} */',
      '  const target = stored.settings.dailyTarget;',
      '  /** @type {boolean} */',
      '  const goal = stored.settings.allowAboveGoal;',
      '  /** @type {Preferences} */',
      '  const preferences = Core.updatePreferences(stored.settings, {});',
      '  /** @type {Minutes} */',
      '  const override = stored.settings.siteOverrides.x.accessMinutes;',
      '}',
      ''
    ].join('\n')
  });
  assert.notEqual(rejected.status, 0);
  for (const [line, pattern] of [
    [4, "Type 'unknown' is not assignable to type 'AccessMinutes'"],
    [6, "Type 'unknown' is not assignable to type 'DailyTarget'"],
    [8, "Type 'unknown' is not assignable to type 'boolean'"],
    [10, "is not assignable to type 'Preferences'"],
    [12, "Property 'x' does not exist on type 'unknown'"]
  ])
    assert.match(rejected.stdout, new RegExp(`rejected\\.js\\(${line},\\d+\\): error TS\\d+: .*${pattern}`));
});

test('tracker core types expose tracker primitives and reject scoring, creation-day, and CSV calls', t => {
  const accepted = typeCheck(t, {
    'accepted.js': [
      '/** @type {ScrollFrictionStrength} */',
      'const strength = TrackerCore.DEFAULT_SCROLL_FRICTION_STRENGTH;',
      '/** @type {LocalDate} */',
      'const today = TrackerCore.localDate();',
      'const parts = TrackerCore.splitInterval(TrackerCore.asEpochTime(0), TrackerCore.asEpochTime(1000));',
      'const pageNow = TrackerCore.asPageTime(performance.now());',
      "const active = TrackerCore.activeMilliseconds({ start: pageNow, end: pageNow, lastInput: pageNow, visible: true, focused: true, mode: 'create' });",
      '/** @param {unknown} value */',
      'function check(value) {',
      '  if (TrackerCore.validLocalDate(value) && TrackerCore.validScrollFrictionStrength(strength)) return [today, parts, active, value];',
      '}',
      ''
    ].join('\n')
  });
  assert.equal(accepted.status, 0, accepted.stdout);
  const rejected = typeCheck(t, {
    'rejected.js': [
      "/** @type {keyof typeof TrackerCore} */ const a = 'score';",
      "/** @type {keyof typeof TrackerCore} */ const b = 'aggregate';",
      "/** @type {keyof typeof TrackerCore} */ const c = 'creationDayFromStored';",
      "/** @type {keyof typeof TrackerCore} */ const d = 'creditCreationDay';",
      "/** @type {keyof typeof TrackerCore} */ const e = 'csv';",
      ''
    ].join('\n')
  });
  assert.notEqual(rejected.status, 0);
  for (const [line, name] of [
    [1, 'score'],
    [2, 'aggregate'],
    [3, 'creationDayFromStored'],
    [4, 'creditCreationDay'],
    [5, 'csv']
  ])
    assert.match(
      rejected.stdout,
      new RegExp(`rejected\\.js\\(${line},\\d+\\): error TS2322: Type '"${name}"' is not assignable`)
    );
});
