# Shared core

`tracker-core.js` and `core.js` are dependency-free and have no DOM, browser-storage, or network access. Each exports CommonJS in Node; in browser bundles, `tracker-core.js` exposes `globalThis.TrackerCore` for tracker content scripts and `core.js` (packaged from `tracker-core.js` + `core.js`) exposes `globalThis.Core` for the background worker and extension pages. Access-guard content scripts load neither module.

Tracker content scripts load only `tracker-core.js`, which provides delivery/scroll-friction limits, clock/duration helpers, `trackingEnabled`, `localDate`/`validLocalDate`, `activeMilliseconds`, and `splitInterval` without parsing or retaining scoring, creation-day, aggregation, preference-editing, or CSV logic. The background worker and extension pages continue to share the packaged `core.js` bundle, which remains the explicit owner of `creationDayFromStored` and `creditCreationDay`.

```js
const core = require('./extension/core/core.js');
const dailyScore = core.score(core.aggregate(day));
```

## Score and classification

```text
score = (createSec + 120 * (posts + replies + comments)) / max(consumeSec, 1)
```

Aggregate recorded sites before calculating the headline score, even if their integration is no longer available. Quotes are a subtype of posts: clients increment both `posts` and `quotes`, but never award a second bonus. Likes, bookmarks, and reposts have no score credit.

`SITES` exposes metadata from the explicit vetted catalog in `extension/sites/index.js`:
stable IDs, display names, exact HTTPS hosts, and allowed action fields. It controls
available-site switches and new collection validation, never permission to display
saved history. Contributions are reviewed through GitHub; see
[Site integrations](../sites/README.md) and [Contributing](../../CONTRIBUTING.md).

`DEFAULT_SETTINGS.trackedSites` enables all seven supported platforms by default,
as declared by each module's `defaultEnabled` flag.
`trackingEnabled(site, settings)` uses that default when the preference is absent
and respects an empty list (all tracking disabled). Malformed non-array saved
selections, including `null`, resolve to all sites Off; only a missing preference
uses catalog defaults. Normalization does not overwrite saved preferences.
Tracking preferences
do not filter historical aggregates or CSV exports. Saved selections never gain
new catalog entries automatically; users can independently enable or disable sites.

`siteForURL` delegates supported HTTPS lookup to the catalog. `classifyPage` is a
compatibility entry point delegating opaque route/editor state to the selected
site's pure classifier; it returns `create`, `consume`, or `neutral`. The actual
routes, selectors, and DOM/action interpretation live together in `extension/sites/<id>.js`.
The core never chooses X-versus-LinkedIn behavior itself.

`activeMilliseconds` clips active intervals to the 30-second idle window and discards gaps over 15 seconds. `splitInterval` divides time at local midnight; `localDate` and `recentDates` use the local calendar.

## Data contract

A day's activity is an object keyed by site (`x`, `linkedin`). Each site contains:

- `consumeSec`, `createSec`: nonnegative seconds, including fractional seconds.
- `posts`, `replies`, `comments`, `likes`, `bookmarks`, `quotes`, `reposts`: nonnegative action counts.

Missing sites and fields aggregate as zero. `recordedSites(day)` identifies safe,
stable historical site IDs, including removed integrations; aggregate stats and
CSV retain those sites independently of the current catalog. `emptyStats()` supplies all fields. The extension stores days under local `YYYY-MM-DD` keys, retaining 30 days including today (or fewer if its history size budget is reached); settings and receipt metadata are separate and excluded from `csv()` exports. See the [storage rules](../README.md#local-storage-and-export).

Top-level access preferences are the user's Default. `siteSettings(site, settings)`
resolves the access limit from Default plus optional `siteOverrides`.
`updatePreferences(settings, changes, site)` validates and copies access limits;
omitting `site` updates Default, and per-site `null` removes an override without
changing creation tracking or recorded history. `settingsSnapshot(settings)` omits
retired nudge preferences without deleting the saved values. Snapshots normalize
invalid durations, targets, booleans, and overrides without mutating storage;
an invalid override inherits Default. Saved settings are unchecked
(`StoredSettings`); `settingsSnapshot` and `siteSettings` parse them into
checked `Preferences`. `updatePreferences` returns `StoredSettings` with the
saved values unchanged and only the checked change added.

`validScrollFrictionStrength` and `SCROLL_FRICTION_LIMITS` share the slider's
50–95% resistance bounds and five-point steps with command receivers. The guard
is the only way a raw value becomes a `ScrollFrictionStrength`. Missing or
invalid restored strength, including older positive values below 50%, resolves
to 50% without rewriting saved preferences.
Slow scrolling defaults on when no choice is saved; saved Off choices are kept.
A saved zero resolves to Off and 50% strength without rewriting storage. New
commands require positive resistance; native scrolling uses the Off switch.

`validAccessMinutes`, `validIntention`, and their exported limits supply the same
rules to forms and receivers. Raw values get the `AccessMinutes` type only
through `validAccessMinutes`; the defaults and `ACCESS_LIMITS` are cast. An
`Intention` is trimmed text of 20–280 characters, and `validIntention` is its
guard. `intentionFromText` checks submitted text with a raw maximum and a trimmed
minimum, then returns the trimmed `Intention` or `null`. New commands never
coerce values. `validLocalDate` rejects impossible calendar
dates. `DELIVERY_LIMITS` bounds packets, items, seconds, IDs, and receipts.
`statsSnapshot` resolves missing or invalid known numbers to zero without
coercing numeric strings. `sumStats` adds site rows, such as one site's rows
across several days. `score` takes only `CreationStats` from `emptyStats`,
`statsSnapshot`, `sumStats` or `aggregate`, so read one stored site row through
`statsSnapshot` first.

`creationDayFromStored` reads one stored date of creation history as a
`CreationDay`. It keeps unknown sites, unknown fields and partial rows, checks
the known numbers that a row has, and turns a malformed row or day into an empty
one. `creditCreationDay` adds time segments and actions to one site's row. The
row gains any missing known field. A quote also counts as a post. Other sites
and fields stay exactly as stored, so the saved format does not change.

`trackingEnabled(site, settings)` reads the site's combined Limit & track choice
from `trackedSites`. Access-session eligibility is enforced by the extension;
creation-score measurements on gated sites require timed or optional above-goal
access. `dailyTarget(settings)` validates the current daily target with a safe
legacy default; goal-based access is off by default.
`aboveDailyTarget(score, target)` is true only when the score is strictly above
the target. Website time
is a separate browsing overview and never enters the score.
`scoreColor` and `badgeText` provide consistent display thresholds.

## Tests

From the repository root:

```sh
node --test extension/core/tests/*.test.js
```

Run `pnpm test` for all core and client tests with the pinned toolchain.
Browser builds package `tracker-core.js` unchanged and assemble `core.js` from `tracker-core.js` and `core.js`.
