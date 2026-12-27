'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const Core = require('../core.js');
const SiteAccess = require('../../src/background/site-access.js');
const { random, caseSeed } = require('../../src/tests/property-harness.js');

const DEFAULT_SEED = 0xc3a710;
const DEFAULT_RUNS = 200;
const MAX_RUNS = 5000;
const VETTED_SITES = Core.SITES.map(site => site.id);
const ALL_ACTIONS = ['posts', 'replies', 'comments', 'likes', 'bookmarks', 'quotes', 'reposts'];
const PASSIVE_ACTIONS = ['likes', 'bookmarks', 'reposts', 'quotes'];
const SCORED_ACTIONS = ['posts', 'replies', 'comments'];
const MALFORMED_VALUES = [
  undefined,
  null,
  '',
  '0',
  '12',
  'true',
  true,
  false,
  -1,
  -0.5,
  NaN,
  Infinity,
  -Infinity,
  [],
  [1],
  {}
];

function integerEnvironment(name, fallback, minimum, maximum) {
  const value = process.env[name] === undefined ? fallback : Number(process.env[name]);
  assert.ok(
    Number.isInteger(value) && value >= minimum && value <= maximum,
    `${name} must be an integer from ${minimum} to ${maximum}`
  );
  return value;
}

function runnerConfiguration() {
  const runs = integerEnvironment('CR_CORE_PROPERTY_RUNS', DEFAULT_RUNS, 1, MAX_RUNS);
  return {
    seed: integerEnvironment('CR_CORE_PROPERTY_SEED', DEFAULT_SEED, 0, 0xffffffff),
    runs,
    case: integerEnvironment('CR_CORE_PROPERTY_CASE', -1, -1, runs - 1)
  };
}

function propertyReplayCommand(config, index) {
  return `CR_CORE_PROPERTY_SEED=${config.seed} CR_CORE_PROPERTY_RUNS=${config.runs} CR_CORE_PROPERTY_CASE=${index} node --test extension/core/tests/core-properties.test.js`;
}

function forAll(config, generate, check) {
  let executed = 0;
  for (let index = 0; index < config.runs; index++) {
    if (config.case !== -1 && config.case !== index) continue;
    const seed = caseSeed(config.seed, index);
    const rng = random(seed);
    const input = generate(rng);
    try {
      check(input);
    } catch (error) {
      let serialized = '<unserializable>';
      try {
        serialized = JSON.stringify(input);
      } catch {}
      throw new Error(
        `${error.message}\nProperty failure: seed=${config.seed}, caseSeed=${seed}, case=${index}\nReplay: ${propertyReplayCommand(config, index)}\nInput: ${serialized}`,
        { cause: error }
      );
    }
    executed++;
  }
  return executed;
}

function randomNonnegativeNumber(rng, maxWhole = 10000) {
  const kind = rng.integer(6);
  if (kind === 0) return 0;
  if (kind === 1) return rng.integer(10) / 8;
  if (kind === 2) return rng.integer(maxWhole) + rng.integer(8) / 8;
  if (kind === 3) return rng.integer(60);
  if (kind === 4) return rng.integer(maxWhole);
  return rng.integer(5) / 1000;
}

function randomStats(rng) {
  return Core.statsSnapshot({
    consumeSec: randomNonnegativeNumber(rng, 20000),
    createSec: randomNonnegativeNumber(rng, 20000),
    posts: rng.integer(40),
    replies: rng.integer(40),
    comments: rng.integer(40),
    likes: rng.integer(80),
    bookmarks: rng.integer(80),
    quotes: rng.integer(40),
    reposts: rng.integer(80)
  });
}

function randomRawStats(rng) {
  const raw = {};
  for (const field of Core.FIELDS) {
    const choice = rng.integer(4);
    if (choice === 0) continue;
    if (choice === 1) raw[field] = rng.pick(MALFORMED_VALUES);
    else raw[field] = randomNonnegativeNumber(rng, 5000);
  }
  if (rng.integer(2) === 0) raw.unknownField = rng.pick(['keep', 42, { nested: true }]);
  return raw;
}

function randomAccessMinutes(rng) {
  return Core.ACCESS_LIMITS.minMinutes + rng.integer(Core.ACCESS_LIMITS.maxMinutes - Core.ACCESS_LIMITS.minMinutes + 1);
}

function randomValidDailyTarget(rng) {
  return (1 + rng.integer(1000)) / 10;
}

function localDayBounds(epochMs) {
  const date = new Date(epochMs);
  const dayStart = new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
  const midnight = new Date(date.getFullYear(), date.getMonth(), date.getDate() + 1).getTime();
  return { date: Core.localDate(date), dayStart, midnight };
}

function assertClose(actual, expected, epsilon = 1e-9, message = '') {
  assert.ok(
    Math.abs(actual - expected) <= epsilon,
    `${message ? `${message}: ` : ''}expected ${actual} to be within ${epsilon} of ${expected}`
  );
}

const config = runnerConfiguration();

test('core property runner is deterministic and reports exact replay commands on failure', () => {
  const sample = () => {
    const seen = [];
    forAll(
      { seed: 99, runs: 8, case: -1 },
      rng => rng.integer(10000),
      value => seen.push(value)
    );
    return seen;
  };
  assert.deepEqual(sample(), sample());
  const replayConfig = { seed: 77, runs: 5, case: 3 };
  let message = '';
  try {
    forAll(
      replayConfig,
      rng => ({ value: rng.integer(100) }),
      () => {
        assert.fail('sentinel');
      }
    );
  } catch (error) {
    message = error.message;
  }
  assert.ok(message.includes('sentinel'));
  assert.ok(message.includes(propertyReplayCommand(replayConfig, 3)));
  assert.ok(message.includes('Input: {"value":'));
});

test('property: creation score is finite, nonnegative, monotonic, and invariant to passive actions', () => {
  forAll(
    config,
    rng => ({
      stats: randomStats(rng),
      createDelta: randomNonnegativeNumber(rng, 2000),
      consumeDelta: randomNonnegativeNumber(rng, 2000),
      scoredField: rng.pick(SCORED_ACTIONS),
      scoredDelta: rng.integer(15),
      passiveField: rng.pick(PASSIVE_ACTIONS),
      passiveDelta: rng.integer(200)
    }),
    ({ stats, createDelta, consumeDelta, scoredField, scoredDelta, passiveField, passiveDelta }) => {
      const base = Core.score(stats);
      assert.ok(Number.isFinite(base) && base >= 0);
      const expected =
        (stats.createSec + 120 * (stats.posts + stats.replies + stats.comments)) / Math.max(stats.consumeSec, 1);
      assert.equal(base, expected);

      const moreCreate = Core.score({ ...stats, createSec: stats.createSec + createDelta });
      assert.ok(moreCreate >= base);

      const moreScored = Core.score({ ...stats, [scoredField]: stats[scoredField] + scoredDelta });
      assert.ok(moreScored >= base);

      const moreConsume = Core.score({ ...stats, consumeSec: stats.consumeSec + consumeDelta });
      assert.ok(moreConsume <= base);

      const withPassive = Core.score({ ...stats, [passiveField]: stats[passiveField] + passiveDelta });
      assert.equal(withPassive, base);

      if (stats.consumeSec <= 1) {
        assert.equal(Core.score({ ...stats, consumeSec: 0 }), base);
        assert.equal(Core.score({ ...stats, consumeSec: 1 }), base);
      }
    }
  );
});

test('property: statsSnapshot is idempotent, non-mutating, and yields finite scores on malformed input', () => {
  forAll(
    config,
    rng => ({ raw: randomRawStats(rng) }),
    ({ raw }) => {
      const before = structuredClone(raw);
      const first = Core.statsSnapshot(raw);
      const second = Core.statsSnapshot(first);
      assert.deepEqual(raw, before);
      assert.deepEqual(second, first);
      assert.deepEqual(Object.keys(first), [...Core.FIELDS]);
      for (const field of Core.FIELDS) {
        assert.ok(Number.isFinite(first[field]) && first[field] >= 0);
      }
      const value = Core.score(first);
      assert.ok(Number.isFinite(value) && value >= 0);
    }
  );
});

test('property: sumStats and aggregate satisfy identity, commutativity, and mediant score bounds', () => {
  forAll(
    config,
    rng => {
      const count = 1 + rng.integer(6);
      const rows = Array.from({ length: count }, () => randomStats(rng));
      const siteIds = VETTED_SITES.slice(0, Math.min(count, VETTED_SITES.length));
      const day = {};
      siteIds.forEach((site, index) => {
        day[site] = rows[index];
      });
      day.retired_site = randomStats(rng);
      day['INVALID SITE'] = { createSec: 9999, consumeSec: 1, posts: 100 };
      return { rows, day };
    },
    ({ rows, day }) => {
      const empty = Core.emptyStats();
      assert.deepEqual(Core.sumStats([rows[0], empty]), rows[0]);
      assert.deepEqual(Core.sumStats([empty, rows[0]]), rows[0]);

      const forward = Core.sumStats(rows);
      const reversed = Core.sumStats([...rows].reverse());
      for (const field of Core.FIELDS) {
        assertClose(forward[field], reversed[field], 1e-9, field);
      }

      const aggregated = Core.aggregate(day);
      const recorded = Core.recordedSites(day);
      assert.equal(recorded.includes('INVALID SITE'), false);
      assert.equal(recorded.includes('retired_site'), true);
      assert.deepEqual(aggregated, Core.sumStats(recorded.map(id => day[id])));

      const activeRows = recorded.map(id => Core.statsSnapshot(day[id])).filter(row => row.consumeSec >= 1);
      if (activeRows.length === recorded.length && activeRows.length > 0) {
        const scores = activeRows.map(Core.score);
        const combined = Core.score(aggregated);
        assert.ok(combined >= Math.min(...scores) - 1e-9);
        assert.ok(combined <= Math.max(...scores) + 1e-9);
      }
    }
  );
});

test('property: score bands, badge text, daily targets, and countdown formatting preserve thresholds', () => {
  forAll(
    config,
    rng => ({
      value: randomNonnegativeNumber(rng, 250),
      target: randomValidDailyTarget(rng),
      msA: rng.integer(2000000) - 5000,
      msB: rng.integer(2000000) - 5000
    }),
    ({ value, target, msA, msB }) => {
      const band = Core.scoreBand(value);
      const color = Core.scoreColor(value);
      if (value >= 1) {
        assert.equal(band, 'high');
        assert.equal(color, '#16804a');
      } else if (value >= 0.5) {
        assert.equal(band, 'mid');
        assert.equal(color, '#b77900');
      } else {
        assert.equal(band, 'low');
        assert.equal(color, '#be3f43');
      }

      const badge = Core.badgeText(value);
      if (value >= 100) assert.equal(badge, '99+');
      else if (value >= 10) assert.equal(badge, value.toFixed(0));
      else assert.equal(badge, value.toFixed(1));

      assert.equal(Core.validDailyTarget(target), true);
      assert.equal(Core.dailyTarget({ dailyTarget: target }), target);
      assert.equal(Core.aboveDailyTarget(target, target), false);
      assert.equal(Core.aboveDailyTarget(value, target), value > target);

      const lowMs = Math.min(msA, msB);
      const highMs = Math.max(msA, msB);
      const lowText = Core.countdown(lowMs);
      const highText = Core.countdown(highMs);
      const parseSeconds = text => {
        assert.match(text, /^\d+:[0-5]\d$/);
        const [minutes, seconds] = text.split(':').map(Number);
        return minutes * 60 + seconds;
      };
      const lowSec = parseSeconds(lowText);
      const highSec = parseSeconds(highText);
      assert.ok(lowSec <= highSec);
      if (lowMs <= 0) assert.equal(lowText, '0:00');
      else {
        assert.ok(lowSec * 1000 >= lowMs);
        assert.ok(lowSec * 1000 - lowMs < 1000);
      }
    }
  );
});

test('property: activeMilliseconds respects idle, focus, visibility, mode, and 15s gap bounds', () => {
  forAll(
    config,
    rng => ({
      start: rng.integer(100000),
      delta: rng.integer(25000) - 2000,
      inputOffset: rng.integer(45000) - 5000,
      hasInput: rng.integer(6) !== 0,
      visible: rng.integer(4) !== 0,
      focused: rng.integer(4) !== 0,
      mode: rng.pick(['create', 'consume', 'neutral', 'other'])
    }),
    ({ start, delta, inputOffset, hasInput, visible, focused, mode }) => {
      const end = start + delta;
      const lastInput = hasInput ? start - inputOffset : null;
      const active = Core.activeMilliseconds({ start, end, lastInput, visible, focused, mode });
      assert.ok(Number.isFinite(active) && active >= 0);
      if (
        !hasInput ||
        !visible ||
        !focused ||
        !['create', 'consume'].includes(mode) ||
        end < start ||
        end - start > 15000
      ) {
        assert.equal(active, 0);
      } else {
        assert.ok(active <= end - start);
        assert.ok(active <= 30000);
        const expected = Math.max(0, Math.min(end, lastInput + 30000) - Math.max(start, lastInput));
        assert.equal(active, expected);
      }
    }
  );
});

test('property: splitInterval conserves duration across midnights and recentDates stays contiguous', () => {
  const baseEpoch = new Date(2026, 0, 1, 0, 0, 0).getTime();
  forAll(
    config,
    rng => {
      const start = baseEpoch + rng.integer(365 * 24 * 60) * 60000 + rng.integer(60000);
      const durationMs = rng.integer(10) === 0 ? -rng.integer(5000) : rng.integer(3 * 86400 * 1000);
      const recentCount = 1 + rng.integer(30);
      return { start, end: start + durationMs, recentCount };
    },
    ({ start, end, recentCount }) => {
      const parts = Core.splitInterval(start, end);
      if (end <= start) {
        assert.deepEqual(parts, []);
      } else {
        assert.ok(parts.length >= 1);
        let totalSec = 0;
        for (let index = 0; index < parts.length; index++) {
          const part = parts[index];
          assert.equal(Core.validLocalDate(part.date), true);
          assert.ok(Number.isFinite(part.sec) && part.sec > 0);
          if (index > 0) assert.ok(part.date > parts[index - 1].date);
          totalSec += part.sec;
        }
        assertClose(totalSec, (end - start) / 1000, 1e-6, 'splitInterval conservation');
        assert.equal(parts[0].date, Core.localDate(new Date(start)));
        assert.equal(parts.at(-1).date, Core.localDate(new Date(end - 1)));
      }

      const dates = Core.recentDates(recentCount, new Date(start));
      assert.equal(dates.length, recentCount);
      assert.equal(dates.at(-1), Core.localDate(new Date(start)));
      for (let index = 0; index < dates.length; index++) {
        assert.equal(Core.validLocalDate(dates[index]), true);
        if (index > 0) assert.ok(dates[index] > dates[index - 1]);
      }
    }
  );
});

test('property: site access budget transitions, midnight rollovers, and restarts preserve invariants', () => {
  const startEpoch = new Date(2026, 2, 1, 23, 50, 0).getTime();
  forAll(
    config,
    rng => {
      const stepCount = 30;
      const events = Array.from({ length: stepCount }, () => ({
        kind: rng.pick([
          'reconcile',
          'reconcile',
          'advance',
          'advance',
          'near-midnight',
          'midnight-rollover',
          'request',
          'confirm',
          'cancel',
          'toggle-focus',
          'toggle-goal',
          'toggle-enabled',
          'change-minutes',
          'restart'
        ]),
        deltaMs: rng.pick([0, 1000, 15000, 60000, 180000, 600000]),
        beforeMidnightMs: rng.pick([1000, 15000, 60000, 120000]),
        daysForward: 1 + rng.integer(3),
        afterMidnightMs: rng.pick([0, 1000, 60000, 300000, 3600000, 250 * 60000]),
        waitMinutes: rng.pick([1, 2, 5, 10]),
        accessMinutes: randomAccessMinutes(rng),
        focused: rng.integer(2) === 1,
        goalAllowed: rng.integer(3) === 0,
        enabled: rng.integer(5) !== 0
      }));
      return { events };
    },
    ({ events }) => {
      let now = startEpoch;
      let state = null;
      let enabled = true;
      let focused = false;
      let goalAllowed = false;
      let accessMinutes = 5;
      let hasRules = false;
      let hasWindows = false;

      const maxBudget = Core.millisecondsFromMinutes(Core.ACCESS_LIMITS.maxMinutes);

      const reconcile = (restart = false) => {
        const bounds = localDayBounds(now);
        const before = structuredClone(state);
        const decision = SiteAccess.reconcileSiteAccess(state, {
          now,
          date: bounds.date,
          dayStart: bounds.dayStart,
          midnight: bounds.midnight,
          restart,
          enabled,
          goalAllowed,
          focused,
          accessMinutes,
          hasRules,
          hasWindows,
          closeAll: false
        });
        assert.deepEqual(state, before);

        if (!enabled) {
          assert.equal(decision.state, null);
          assert.equal(decision.rules, 'unrestricted');
          assert.equal(decision.alarmAt, null);
          assert.equal(decision.clearWindows, true);
        } else {
          assert.equal(decision.clearWindows, false);
          if (decision.state?.phase === 'session' && decision.state.remainingMs !== null) {
            assert.ok(decision.state.remainingMs >= 0);
            assert.ok(decision.state.remainingMs <= maxBudget);
          }
          if (decision.rules === 'session' && !goalAllowed) {
            assert.equal(decision.state?.phase, 'session');
            assert.ok(decision.state.remainingMs > 0);
            if (focused) {
              assert.equal(decision.alarmAt, now + decision.state.remainingMs);
            } else {
              assert.equal(decision.alarmAt, null);
            }
          } else {
            assert.equal(decision.alarmAt, null);
          }
          if (before?.phase === 'session' && before.date === bounds.date && !restart) {
            const expectedRemaining = before.clock?.running
              ? Math.min(before.remainingMs ?? 0, Math.max(0, before.clock.expiresAt - now))
              : before.remainingMs;
            if (expectedRemaining > 0) {
              assert.equal(decision.state?.phase, 'session');
              assert.equal(decision.state.remainingMs, expectedRemaining);
            } else if (goalAllowed) {
              assert.equal(decision.state?.phase, 'session');
              assert.equal(decision.state.remainingMs, expectedRemaining);
            } else {
              assert.equal(decision.state?.remainingMs ?? null, null);
              assert.equal(decision.expire, before.remainingMs !== null || before.clock !== null || hasRules);
            }
          }
          if (before?.phase === 'session' && before.date && before.date !== bounds.date) {
            const refilledBudget = Core.millisecondsFromMinutes(accessMinutes);
            assert.equal(decision.state?.phase, 'session');
            assert.equal(decision.state.refilledAt, bounds.dayStart);
            if (
              restart ||
              (!(before.clock?.running && before.clock.expiresAt >= bounds.dayStart) &&
                !(before.goalActive && !goalAllowed))
            ) {
              assert.equal(decision.state.remainingMs, refilledBudget);
              assert.equal(decision.state.date, bounds.date);
            } else {
              const expectedRemaining = Math.max(0, refilledBudget - Math.max(0, now - bounds.dayStart));
              if (expectedRemaining > 0 || goalAllowed) {
                assert.equal(decision.state.remainingMs, expectedRemaining);
              } else {
                assert.equal(decision.state.remainingMs, null);
                assert.equal(decision.expire, true);
              }
            }
          }
        }

        state = decision.state;
        hasRules = decision.rules === 'session';
        hasWindows = decision.window !== null;

        const stored = SiteAccess.storedFromSiteAccess(state);
        const restored = SiteAccess.siteAccessFromStored(stored, now);
        if (state === null) {
          assert.equal(restored, null);
        } else if (state.phase === 'request') {
          assert.deepEqual(restored, state);
        } else {
          assert.equal(restored?.phase, 'session');
          assert.equal(restored.date, state.date);
          assert.equal(restored.refilledAt, state.refilledAt);
          assert.equal(restored.goalActive, state.goalActive);
          assert.deepEqual(restored.clock, state.clock);
          assert.equal(restored.remainingMs ?? 0, state.remainingMs ?? 0);
        }
        assert.deepEqual(SiteAccess.siteAccessFromStored(SiteAccess.storedFromSiteAccess(restored), now), restored);
        const recheckFacts = {
          now,
          date: bounds.date,
          dayStart: bounds.dayStart,
          midnight: bounds.midnight,
          restart: false,
          enabled,
          goalAllowed,
          focused,
          accessMinutes,
          hasRules,
          hasWindows,
          closeAll: false
        };
        const directDecision = SiteAccess.reconcileSiteAccess(state, recheckFacts);
        const restoredDecision = SiteAccess.reconcileSiteAccess(restored, recheckFacts);
        assert.equal(restoredDecision.rules, directDecision.rules);
        assert.equal(restoredDecision.alarmAt, directDecision.alarmAt);
        assert.equal(restoredDecision.expire, directDecision.expire);
        assert.equal(restoredDecision.clearWindows, directDecision.clearWindows);
        assert.deepEqual(restoredDecision.window, directDecision.window);
        assert.equal(restoredDecision.state?.remainingMs ?? 0, directDecision.state?.remainingMs ?? 0);
      };

      for (const event of events) {
        if (event.kind === 'advance') {
          now += event.deltaMs;
          reconcile(false);
        } else if (event.kind === 'near-midnight') {
          const bounds = localDayBounds(now);
          const candidate = bounds.midnight - event.beforeMidnightMs;
          if (candidate > now) now = candidate;
          reconcile(false);
        } else if (event.kind === 'midnight-rollover') {
          const current = new Date(now);
          const nextMidnight = new Date(
            current.getFullYear(),
            current.getMonth(),
            current.getDate() + event.daysForward
          ).getTime();
          now = nextMidnight + event.afterMidnightMs;
          reconcile(false);
        } else if (event.kind === 'restart') {
          now += event.deltaMs;
          reconcile(true);
        } else if (event.kind === 'request') {
          const waitMs = Core.millisecondsFromMinutes(event.waitMinutes);
          const before = state;
          const next = SiteAccess.requestAccess(state, waitMs, now);
          if (before?.phase === 'request' || (before?.phase === 'session' && before.remainingMs)) {
            assert.equal(next, before);
          } else {
            assert.deepEqual(next, { phase: 'request', readyAt: now + waitMs, waitMs });
          }
          state = next;
          reconcile(false);
        } else if (event.kind === 'confirm') {
          const result = SiteAccess.confirmRequest(state, accessMinutes, now);
          const shouldBeReady = state?.phase === 'request' && now >= state.readyAt;
          assert.equal(result.ready, shouldBeReady);
          if (result.ready) {
            assert.equal(result.state.remainingMs, Core.millisecondsFromMinutes(accessMinutes));
            assert.equal(result.state.refilledAt, now);
            assert.deepEqual(result.state.clock, { running: false });
            state = result.state;
          }
          reconcile(false);
        } else if (event.kind === 'cancel') {
          const before = state;
          state = SiteAccess.cancelRequest(state);
          if (before?.phase === 'request') assert.equal(state, null);
          else assert.equal(state, before);
          reconcile(false);
        } else if (event.kind === 'toggle-focus') {
          focused = event.focused;
          reconcile(false);
        } else if (event.kind === 'toggle-goal') {
          goalAllowed = event.goalAllowed;
          reconcile(false);
        } else if (event.kind === 'toggle-enabled') {
          enabled = event.enabled;
          reconcile(false);
        } else if (event.kind === 'change-minutes') {
          accessMinutes = event.accessMinutes;
          reconcile(false);
        } else {
          reconcile(false);
        }
      }
    }
  );
});

test('property: running-clock midnight rollover spends or exhausts the refilled daily budget from midnight', () => {
  const baseMidnight = new Date(2026, 4, 15, 0, 0, 0).getTime();
  forAll(
    config,
    rng => {
      const initialMinutes = randomAccessMinutes(rng);
      const refillMinutes = randomAccessMinutes(rng);
      const beforeMidnightMs = 1 + rng.integer(Core.millisecondsFromMinutes(initialMinutes));
      const refillMs = Core.millisecondsFromMinutes(refillMinutes);
      const exhaust = rng.integer(2) === 1;
      const afterMidnightMs = exhaust ? refillMs + rng.integer(600000) : rng.integer(refillMs);
      const restart = rng.integer(4) === 0;
      const focusedAfter = rng.integer(2) === 1;
      return { initialMinutes, refillMinutes, beforeMidnightMs, afterMidnightMs, restart, focusedAfter };
    },
    ({ initialMinutes, refillMinutes, beforeMidnightMs, afterMidnightMs, restart, focusedAfter }) => {
      const beforeNow = baseMidnight - beforeMidnightMs;
      const beforeBounds = localDayBounds(beforeNow);
      const waitMs = Core.millisecondsFromMinutes(1);
      const requested = SiteAccess.requestAccess(null, waitMs, beforeNow - waitMs);
      const confirmed = SiteAccess.confirmRequest(requested, initialMinutes, beforeNow);
      assert.equal(confirmed.ready, true);

      const runningBefore = SiteAccess.reconcileSiteAccess(confirmed.state, {
        now: beforeNow,
        date: beforeBounds.date,
        dayStart: beforeBounds.dayStart,
        midnight: beforeBounds.midnight,
        restart: false,
        enabled: true,
        goalAllowed: false,
        focused: true,
        accessMinutes: initialMinutes,
        hasRules: false,
        hasWindows: false,
        closeAll: false
      });
      assert.equal(runningBefore.state?.phase, 'session');
      assert.equal(runningBefore.state.clock?.running, true);
      assert.ok(runningBefore.state.clock.expiresAt >= baseMidnight);

      const afterNow = baseMidnight + afterMidnightMs;
      const afterBounds = localDayBounds(afterNow);
      const refillMs = Core.millisecondsFromMinutes(refillMinutes);
      const decision = SiteAccess.reconcileSiteAccess(runningBefore.state, {
        now: afterNow,
        date: afterBounds.date,
        dayStart: afterBounds.dayStart,
        midnight: afterBounds.midnight,
        restart,
        enabled: true,
        goalAllowed: false,
        focused: focusedAfter,
        accessMinutes: refillMinutes,
        hasRules: true,
        hasWindows: true,
        closeAll: false
      });
      assert.equal(decision.state?.phase, 'session');
      assert.equal(decision.state.refilledAt, afterBounds.dayStart);
      assert.equal(decision.state.date, afterBounds.date);

      if (restart) {
        assert.equal(decision.state.remainingMs, refillMs);
        assert.equal(decision.rules, 'session');
        assert.equal(decision.expire, false);
        assert.equal(decision.window?.start, afterNow);
      } else {
        assert.equal(decision.window?.start, afterBounds.dayStart);
        const expectedRemaining = Math.max(0, refillMs - afterMidnightMs);
        if (expectedRemaining > 0) {
          assert.equal(decision.state.remainingMs, expectedRemaining);
          assert.equal(decision.rules, 'session');
          assert.equal(decision.expire, false);
          assert.equal(decision.alarmAt, focusedAfter ? afterNow + expectedRemaining : null);
        } else {
          assert.equal(decision.state.remainingMs, null);
          assert.equal(decision.rules, 'none');
          assert.equal(decision.expire, true);
          assert.equal(decision.alarmAt, null);
          assert.equal(decision.window?.end, afterBounds.dayStart + refillMs);
        }
      }
    }
  );
});

test('property: siteAccessFromStored never throws on fuzzed storage and sameStoredEntry is symmetric', () => {
  const now = new Date(2026, 5, 10, 14, 0, 0).getTime();
  const maxBudget = Core.millisecondsFromMinutes(Core.ACCESS_LIMITS.maxMinutes);
  const candidateKeys = ['remainingMs', 'expiresAt', 'refilledAt', 'date', 'readyAt', 'waitMs', 'goalActive', 'extra'];
  forAll(
    config,
    rng => {
      if (rng.integer(5) === 0) return { raw: rng.pick(MALFORMED_VALUES) };
      const raw = {};
      for (const key of candidateKeys) {
        if (rng.integer(3) === 0) continue;
        if (key === 'date') raw[key] = rng.pick(['2026-06-10', '2026-02-29', 'invalid', 123, null]);
        else if (key === 'goalActive') raw[key] = rng.pick([true, false, 1, 'true', null]);
        else if (key === 'waitMs') raw[key] = rng.pick([60000, 300000, 0, -60000, 60001, 241 * 60000, '60000', NaN]);
        else
          raw[key] = rng.pick([
            0,
            1000,
            now - 1000,
            now + 60000,
            now + maxBudget + 1,
            maxBudget,
            maxBudget + 1,
            -1,
            NaN,
            Infinity,
            '100',
            null
          ]);
      }
      return { raw };
    },
    ({ raw }) => {
      const parsed = SiteAccess.siteAccessFromStored(raw, now);
      if (parsed !== null) {
        assert.ok(parsed.phase === 'request' || parsed.phase === 'session');
        if (parsed.phase === 'session') {
          if (parsed.remainingMs !== null) {
            assert.ok(
              Number.isFinite(parsed.remainingMs) && parsed.remainingMs >= 0 && parsed.remainingMs <= maxBudget
            );
          }
          if (parsed.date !== null) assert.equal(Core.validLocalDate(parsed.date), true);
        } else {
          assert.ok(Number.isFinite(parsed.readyAt) && parsed.readyAt > 0);
          assert.ok(parsed.readyAt <= now + SiteAccess.waitDuration(parsed));
        }
        const stored = SiteAccess.storedFromSiteAccess(parsed);
        const reversed = Object.fromEntries(Object.entries(stored).reverse());
        assert.equal(SiteAccess.sameStoredEntry(stored, stored), true);
        assert.equal(SiteAccess.sameStoredEntry(stored, reversed), true);
        assert.equal(SiteAccess.sameStoredEntry(reversed, stored), true);
      }
    }
  );
});

test('property: creationDayFromStored, creditCreationDay, and csv preserve storage invariants', () => {
  forAll(
    config,
    rng => {
      const targetSite = rng.pick(VETTED_SITES);
      const otherSite = rng.pick(VETTED_SITES.filter(site => site !== targetSite));
      const day = {
        [targetSite]: randomRawStats(rng),
        [otherSite]: randomRawStats(rng),
        retired_site: { consumeSec: 10, posts: 1, legacyFlag: 'keep' }
      };
      const makeSegments = () =>
        Array.from({ length: rng.integer(5) }, () => ({
          mode: rng.pick(['consume', 'create']),
          sec: rng.integer(120) / 8
        }));
      const makeActions = () =>
        Array.from({ length: rng.integer(6) }, () => ({
          action: rng.pick(ALL_ACTIONS)
        }));
      return {
        targetSite,
        otherSite,
        day,
        segmentsA: makeSegments(),
        actionsA: makeActions(),
        segmentsB: makeSegments(),
        actionsB: makeActions()
      };
    },
    ({ targetSite, otherSite, day, segmentsA, actionsA, segmentsB, actionsB }) => {
      const before = structuredClone(day);
      const parsed = Core.creationDayFromStored(day);
      assert.deepEqual(day, before);
      assert.deepEqual(Core.creationDayFromStored(parsed), parsed);
      assert.equal(parsed.retired_site.legacyFlag, 'keep');

      const step1 = Core.creditCreationDay(day, targetSite, segmentsA, actionsA);
      assert.deepEqual(day, before);
      assert.equal(step1[otherSite], day[otherSite]);
      assert.equal(step1.retired_site, day.retired_site);

      const step2 = Core.creditCreationDay(step1, targetSite, segmentsB, actionsB);
      const combined = Core.creditCreationDay(
        day,
        targetSite,
        [...segmentsA, ...segmentsB],
        [...actionsA, ...actionsB]
      );
      assert.deepEqual(Core.statsSnapshot(step2[targetSite]), Core.statsSnapshot(combined[targetSite]));

      const quoteCount = [...actionsA, ...actionsB].filter(entry => entry.action === 'quotes').length;
      const postCount = [...actionsA, ...actionsB].filter(entry => entry.action === 'posts').length;
      const initial = Core.statsSnapshot(day[targetSite]);
      const finalStats = Core.statsSnapshot(combined[targetSite]);
      assertClose(finalStats.quotes, initial.quotes + quoteCount, 1e-9, 'quotes');
      assertClose(finalStats.posts, initial.posts + postCount + quoteCount, 1e-9, 'posts');

      const exportData = {
        '2026-06-11': combined,
        '2026-06-10': parsed,
        settings: { accessMinutes: 5 },
        _receipts: ['a']
      };
      const output = Core.csv(exportData);
      assert.ok(output.endsWith('\r\n'));
      const lines = output.slice(0, -2).split('\r\n');
      assert.equal(lines[0], ['date', 'site', ...Core.FIELDS, 'score'].join(','));
      let previousDate = '';
      for (const line of lines.slice(1)) {
        const columns = line.split(',');
        assert.equal(columns.length, Core.FIELDS.length + 3);
        const [date, site] = columns;
        assert.equal(Core.validLocalDate(date), true);
        assert.ok(date >= previousDate);
        previousDate = date;
        const expectedStats = Core.statsSnapshot(exportData[date][site]);
        assert.equal(columns.at(-1), Core.score(expectedStats).toFixed(3));
      }
    }
  );
});

test('property: settingsSnapshot, siteSettings, and updatePreferences maintain preference invariants', () => {
  forAll(
    config,
    rng => {
      const siteA = rng.pick(VETTED_SITES);
      const siteB = rng.pick(VETTED_SITES.filter(site => site !== siteA));
      const rawSettings = {
        accessMinutes: rng.integer(3) === 0 ? rng.pick(MALFORMED_VALUES) : randomAccessMinutes(rng),
        waitMinutes: rng.integer(3) === 0 ? rng.pick(MALFORMED_VALUES) : randomAccessMinutes(rng),
        dailyTarget: rng.integer(3) === 0 ? rng.pick(MALFORMED_VALUES) : randomValidDailyTarget(rng),
        allowAboveGoal: rng.pick([true, false, 'true', 1, undefined]),
        intentionHistoryEnabled: rng.pick([true, false, 'false', 0, undefined]),
        scrollFrictionEnabled: rng.pick([true, false, 'yes', undefined]),
        scrollFrictionStrength: rng.pick([0, 25, 50, 55, 75, 95, 100, '75', undefined]),
        trackedSites: rng.pick([undefined, [], [siteA], [siteA, 'retired', 7], 'invalid', null]),
        nudgeEnabled: true,
        nudgeMinutes: 1,
        siteOverrides: {
          [siteA]: { accessMinutes: rng.pick([randomAccessMinutes(rng), 0, 'bad']), nudgeEnabled: true },
          [siteB]: rng.pick([{ waitMinutes: randomAccessMinutes(rng) }, 'invalid'])
        }
      };
      return {
        siteA,
        siteB,
        rawSettings,
        newGlobalMinutes: randomAccessMinutes(rng),
        newSiteMinutes: randomAccessMinutes(rng)
      };
    },
    ({ siteA, siteB, rawSettings, newGlobalMinutes, newSiteMinutes }) => {
      const before = structuredClone(rawSettings);
      const snapshot = Core.settingsSnapshot(rawSettings);
      assert.deepEqual(rawSettings, before);
      assert.deepEqual(Core.settingsSnapshot(snapshot), snapshot);
      assert.equal(Core.validAccessMinutes(snapshot.accessMinutes), true);
      assert.equal(Core.validAccessMinutes(snapshot.waitMinutes), true);
      assert.equal(Core.validDailyTarget(snapshot.dailyTarget), true);
      assert.equal(Core.validScrollFrictionStrength(snapshot.scrollFrictionStrength), true);
      assert.equal(typeof snapshot.allowAboveGoal, 'boolean');
      assert.equal(typeof snapshot.intentionHistoryEnabled, 'boolean');
      assert.equal(typeof snapshot.scrollFrictionEnabled, 'boolean');
      assert.equal(Object.hasOwn(snapshot, 'nudgeEnabled'), false);
      assert.equal(Object.hasOwn(snapshot, 'nudgeMinutes'), false);
      assert.ok(snapshot.trackedSites.every(site => typeof site === 'string'));

      if (rawSettings.scrollFrictionStrength === 0) {
        assert.equal(snapshot.scrollFrictionEnabled, false);
      }

      assert.equal(Core.trackingEnabled('not-a-vetted-site', rawSettings), false);
      if (rawSettings.trackedSites !== undefined && !Array.isArray(rawSettings.trackedSites)) {
        for (const site of VETTED_SITES) assert.equal(Core.trackingEnabled(site, rawSettings), false);
      }

      const withGlobal = Core.updatePreferences(rawSettings, { accessMinutes: newGlobalMinutes });
      assert.deepEqual(rawSettings, before);
      assert.equal(Core.settingsSnapshot(withGlobal).accessMinutes, newGlobalMinutes);

      const withOverride = Core.updatePreferences(withGlobal, { accessMinutes: newSiteMinutes }, siteA);
      assert.equal(Core.siteSettings(siteA, withOverride).accessMinutes, newSiteMinutes);
      assert.equal(Core.siteSettings(siteB, withOverride).accessMinutes, newGlobalMinutes);

      const clearedOverride = Core.updatePreferences(withOverride, { accessMinutes: null }, siteA);
      assert.equal(Core.siteSettings(siteA, clearedOverride).accessMinutes, newGlobalMinutes);
    }
  );
});
