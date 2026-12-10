# CreateRatio browser extension

A dependency-free Manifest V3 extension for intentional access and local
creating-versus-consuming tracking on X, LinkedIn, TikTok, Instagram, Facebook, YouTube and Reddit.

## Layout and installation

- `src/manifest.json`: browser permissions and packaged runtime entry points.
- `src/background/`: background worker, access blocking, history, and website time.
- `src/content/`: creation tracker, access guard, route hook, DOM helpers, and optional scroll friction.
- `src/pages/`: popup, Settings, dashboard, and blocked-page HTML, scripts, and page-specific styles.
- `src/shared/`: shared UI styles, refill animation, and feedback.
- `src/icons/`: extension icons.
- `src/tests/`: cross-feature tracers, seeded lifecycle properties, build checks,
  and shared test harnesses.
- `browser-tests/`: real Chromium journeys against the generated Chrome bundle.
- `core/`: browser-independent scoring, time, history, and data helpers with tests.
- `sites/`: vetted website tracking adapters, catalog, and colocated tests.
- `build.js` and `package.json`: build and test commands.

The build copies the explicitly listed runtime assets to flat packaged paths;
icons retain their `icons/` directory. HTML links, script imports, and manifest
paths refer to the packaged layout, not the source folders. Focused `.test.js`
files live beside the modules or pages they test; cross-feature tests and shared
harnesses stay in `src/tests/`. Test commands discover tests recursively, and the
explicit build asset list excludes tests and harnesses.

[Install the published Chrome extension from the Chrome Web Store](https://chromewebstore.google.com/detail/kopbjmlmjpnkekffalpbjfhmbhgbgamk).
Save drafts on enabled gated sites before installing; existing tabs redirect
to the access gate.
[Install the published Firefox add-on](https://addons.mozilla.org/en-US/firefox/addon/createratio/).
For development builds or Edge, follow the
[build and installation instructions](../README.md#build-and-install).
Edge does not have a published store release.
The standalone website lives separately in `../site/`.

## Runtime structure

Pure functions in `core/` and `sites/` express scoring, classification, and
preference decisions. Stateful modules keep their implementation private behind
small interfaces; browser effects remain explicit. The background's single
serialization queue protects shared read-modify-write operations.

```mermaid
flowchart LR
  Messages["Extension pages and creation tracker"] --> Client["Reply contracts<br/>src/shared/messages.js"]
  Client -->|messages| Queue["Shared queue<br/>src/background/background.js"]
  Events["Alarms, tabs, focus, startup"] -->|tasks| Queue
  Queue --> Dispatch["Message dispatch<br/>src/background/background.js"]
  Queue --> Access["Access session and Limit & track<br/>src/background/blocker.js"]
  Queue --> Website["Website time sampling<br/>src/background/web-time.js"]
  Dispatch --> Contracts["Command and sender contracts<br/>src/background/message-contracts.js"]
  Access --> Contracts
  Access --> Model["Site access decisions<br/>src/background/site-access.js"]
  Dispatch --> Access
  Dispatch --> Website
  Dispatch --> History["History recording and retention<br/>src/background/history.js"]
  Website --> History
  History --> Local["storage.local"]
  Access --> Effects["Storage, request rules, alarms, tabs"]
```

The access module owns Limit & track changes and recovery; its reconcile and access-request decisions are pure functions in `site-access.js`, and `blocker.js` applies them. The history module
owns date buckets, accumulation, receipt rollover, retention, and clearing;
creation tracking and website time remain distinct measurements.

Domain policies in `core/` own duration, intention, calendar-date, and delivery
limits. Forms preview these rules; command receivers enforce them. Command
contracts own native sender identity, page/frame authority, and packet shape.
The reply adapter refuses malformed successes before queues acknowledge packets
or access pages navigate. Access eligibility and browser permissions remain
execution-time checks, not cached validation results.

Settings and the dashboard refresh from storage changes instead of polling the
worker. The dashboard also refreshes at local midnight. Popup and access-page
polling remains limited to open extension UI. Website-time writes refresh only
the dashboard's browsing view; countdown-only access writes do not trigger
cross-page refreshes. Content guards check at session expiry and on focus or
preference changes. Creation trackers deliver real measurements every five seconds,
without empty periodic worker requests. Failed synchronization retries only while
focused, using the existing interval with backoff from five seconds to at most one
request per minute. A valid snapshot clears that retry state; hidden clients without
pending measurements remain quiet.

Downloaded updates wait while extension pages or fresh creation tracking are in
use. The popup, Settings, dashboard and access page show **Update ready**. **Update
now** requires confirmation to protect unsaved settings and intention drafts.
Before reloading, the worker pauses content clients, drains acknowledged delivery
and serialized writes, and checks that the website tabs have not changed. Failed
preparation resumes tracking and leaves the update pending for a later attempt.
Repeated preparation preserves the original activity state, and a ten-second lease
resumes clients if preparation is abandoned. A persistent recovery marker is saved
before client teardown. Replacement workers restore stopped clients before retrying
an update; the marker is cleared only after successful restoration. Failed recovery
reuses the pending-update alarm rather than adding another timer. Discarded tabs are
excluded from live coordination and receive normal scripts when restored.
Update installation reinjects the manifest's scripts into authorized website tabs
without reloading their documents. Timers, listeners and observers have explicit
cleanup; route-hook installation is idempotent. Closed, loading or inaccessible
tabs rely on normal navigation injection. Chrome controls store availability and
downloads; unpacked installations do not receive store updates.

Owning data modules normalize restored records separately from new commands.
History reads normalize copies without rewriting saved records; numeric strings
receive no score credit. Invalid sessions and impossible waits grant no access.
Ambiguous receipt journals retire their generation without deleting totals.
Malformed non-array tracking selections recover to all sites Off. Missing
preferences retain normal defaults; repairing a selection requires an explicit
choice and never revives a discarded session.
Creation tracking's exact HTTPS hosts, access gating's HTTP/S aliases and
subdomains, and website time's general non-private domains remain separate.

### Creation tracking delivery order

Sender authorization, packet validation, and access eligibility stay in the
background. Preparation must precede generation validation and must not repeat
between that check and recording: midnight preparation can retire legacy receipts.

```mermaid
sequenceDiagram
  participant Tracker as Creation tracker
  participant Background as Background (shared queue)
  participant History as History module
  participant Access as Access session module
  participant Storage as storage.local
  Tracker->>Background: Ingest packet
  Note over Background: Command contracts authorize native sender
  Background->>History: prepare()
  Background->>Storage: Read settings and generation
  Note over Background: Check generation, tracking settings, and packet contents
  Background->>Access: Reconcile access eligibility
  Background->>History: recordCreation(packet)
  Note over History: Deduplicate before changing totals
  History->>Storage: Save totals, receipts, and rollover generation together (new packets only)
  Background->>Background: snapshot()
  Note over Background: Snapshot may prepare for a new date
  Background-->>Tracker: Totals and current generation
  Note over Tracker: Reply contracts validate before acknowledgement
```

Closures, adapters, queues, and timers do not survive worker replacement.
Preferences, access budgets, receipts, and histories are reconstructed from
`storage.local`; the `storage.session` initialization marker distinguishes worker
replacement from a browser restart. Website-time checkpoints survive worker dormancy in `storage.session`, but not
browser restarts or extension updates.

## Using the extension

- **Popup:** today's score and all four sites' request/end-access controls.
  Off sites open directly. Session-time editing lives only in Settings.
- **Settings:** four expandable sections, with **Websites** open initially.
  Opening **Browsing**, **Privacy** or **Your data** closes the previous section.
  **Websites** holds Limit & track switches, the Default session and per-site
  duration menus. Choose a preset or **Custom…** for 1–240 whole minutes; custom
  edits require **Save** or **Cancel**. Choosing **Default** or the reset button
  removes a site override. Off disables editing without losing saved times.
  **Browsing** holds Slow scrolling and Above-goal access; **Privacy** holds
  intention saving and Website time; **Your data** holds exports and clearing.
  Long explanations stay in disclosures. Preferences save automatically, except
  an unconfirmed custom-time draft. New times affect new sessions and midnight
  refills, not a running budget.
- **Dashboard:** per-site totals, charts, all-website time, intention history,
  shareable daily/seven-day PNG cards, detailed reports, and CSV exports.

### Browser agents and accessibility

Browser agents use the same UI as people; there is no public agent API or
external messaging bridge. Tools must support installed extension pages.
Open CreateRatio from the extensions menu; use **Open dashboard** or **Settings**
for full pages rather than hard-coding an installation-specific extension ID.

Site-access buttons have site-specific accessible names and describe the current
state. Settings expose native section disclosures, switches and labeled duration menus;
dashboard views expose pressed states and hide inactive panels. The access gate
exposes its form, intention requirements, waiting/active regions, and disabled
confirmation state. Use roles and names, not row positions. Check save status or
errors after actions. All intention, wait, and explicit confirmation rules remain.

The public [AI and browser-agent guide](https://createratio.com/llms.txt) covers
these workflows and consent boundaries. Reading this guide does not grant an
agent permission to change settings, export private data, or bypass access gates.

### Site access

Enabled X, Twitter aliases, LinkedIn, TikTok and Instagram, including subdomains,
are blocked on HTTP and HTTPS. Blocking covers the whole site, including posting
and messages.

1. Visit a blocked site or choose **Request access**.
2. Write an intention of 20–280 characters and start the **five-minute wait** by
   default, configurable from 1–240 minutes in Settings.
3. Explicitly confirm access when the wait finishes. Waiting alone never unlocks.
4. Use the shared per-site active-time budget: **five minutes** by default,
   configurable from 1–240 minutes in Settings. Only the active tab in a focused
   browser window uses the budget; other sites remain blocked.

Reloading does not reset the wait. Once the wait finishes, the request stays
ready until you confirm it, cancel it, or turn **Limit & track** off for that
site. The popup can end access early. Remaining budgets survive restarts and
refill to the configured duration at local midnight, without accumulating.
Never-opened sites stay blocked; manually ending a session cancels its daily refill.

**Save drafts before expiry:** open tabs redirect to the local blocked page.

Optional **Settings → Browsing → Above-goal access** skips gates and timers only
while today's aggregate score is strictly above the current daily target
(default 1.0). Existing timed budgets pause. At or below the target, on a new day,
or when disabled, normal gates return unless a timed budget still has time.

### Tracking choices

All seven supported platforms start with **Limit & track** On for fresh installs.
Existing saved On/Off choices are preserved. Off removes the site's gate,
wait, timer, and new creation-score measurements together. Saved duration and
history remain. Off discards the current budget and waiting request, including
its midnight refill. Re-enabling requires a fresh intention and wait unless
optional above-goal access applies. Fresh trusted input is required to measure.

All seven use the same intention, wait and active-time budgets. Manage each site's
**Limit & track** in Settings. Enabled sites require access sessions. Save drafts
before installing or enabling a site.

Integrations declare their default activation; saved site selections never gain
new sites automatically. Arbitrary domains or user scripts cannot be added from the UI. Integrations without explicit gate support appear under
**Tracking only**. Enabling one measures supported creating/consuming time and
submit interactions and applies the shared Slow scrolling preference. It never
adds an access gate, intention, wait, or session timer. Off stops measurements and
restores native scrolling while keeping history.

### Slow scrolling

**Settings → Browsing → Slow scrolling** is on by default at **50% resistance**. Saved Off
choices are preserved. Its **Scroll resistance** slider ranges from **50% (Light)**
to **95% (Heavy)** in five-point steps. Higher resistance means less vertical page
movement for the same wheel or trackpad gesture, in either direction. The default
**50%** moves the page half as far; **75%** moves it a quarter as far; **95%** moves
it one twentieth as far. Every enabled strength adds resistance; the maximum still
allows movement. Turn the switch off for native scrolling; it remembers your
strength for next time. Saved positive strengths below 50% resolve to 50%. A saved
zero resolves to Off with 50% ready for re-enabling.

The percentage and distance preview update while dragging; the preference saves
when you release the slider or use its keyboard controls. It applies to open tabs
without a reload. Changes replace only a cached scroll multiplier, without a
timer, popup, or queued animation. It applies only to consuming pages on enabled
integrations, using the page classification below. Gated sites additionally need
timed or above-goal access; tracking-only integrations need their tracking switch
On. Turning either kind of site Off also removes its scroll friction.

Editors, messaging routes, nested scroll panels, horizontal gestures, and zoom
stay native. When the document cannot scroll, including when its overflow is
hidden or clipped, an inner container becomes the page surface only if it is the
sole scrollable ancestor under the pointer and fills at least half the viewport
height. Panels inside another scrollable container stay native regardless of
height; a lone smaller panel stays native too. An independently scrolling body
is included in that ancestry; body overflow propagated to the viewport is not
counted as a separate scroller. A body's hidden or clipped overflow only locks
the document when it propagates to the viewport; root overflow and CSS
containment can prevent that propagation. Keyboard scrolling, touch gestures, and scrollbar
dragging are unchanged. Line-based wheel input uses a 16-pixel
line; page-based input uses the height of the surface being scrolled. Physical
trackpad feel and native wheel settings vary by browser and operating system.
No scroll distances or additional activity data are saved.

The tracker owns the optional wheel listener and removes it when the page becomes
inactive, neutral, creating, disabled, or stopped. Scroll handling adds no timers,
observers or background messages. It retains at most one last-target DOM reference
for fractional movement. Handling another surface replaces that reference; an
actual speed change clears it, including switching Off or tracker deactivation.
A removed surface and its subtree can remain retained until one of those events.
Settings previews do not send messages. Committed adjustments keep at most one
in-flight save and one replaceable latest choice; they do not queue every
intermediate slider value.

## Measurement and score

Creation-score measurements require the site's tracking switch On. Gated sites
additionally require timed or optional above-goal access. Both the content tracker
and background reject measurements while blocked or Off. Tracking-only sites have
no access budget. A gated site's budget counts all active-tab time, including creating,
consuming, and neutral pages—not only consuming time. Default changes affect
inherited times, while explicit site overrides remain unchanged. Duration changes
apply to new sessions and midnight refills, not the current budget.

Tracking runs on HTTPS X and LinkedIn hosts, with and without `www.`.
Old Twitter URLs must redirect to X first.

| Site | Consuming | Creating |
| --- | --- | --- |
| X | Home, Explore, Search, other profiles and status pages | Focused post, reply, or quote editors |
| LinkedIn | Feed and other personal/company/school profiles | Focused post, comment, or direct-message editors |
| TikTok | For You, Following, Explore, Search, tags, music, profiles, videos and photos | Focused comment, upload-caption, or message editors |
| Instagram | Feed, Explore, Search, Reels, tagged feeds, posts, stories and profiles | Focused comment, dialog-caption, or message editors |
| Facebook | Home, Watch feed, reels, group feeds/posts, supported permalink and numeric-profile routes | Focused post-dialog, comment, or messaging-page editors |
| YouTube | Home, watch, Shorts, search, playlists, supported feeds and channels | Focused comment editors |
| Reddit | Home, community feeds, search, threads and profiles | Focused post, comment, or message-compose editors |

Known own profiles and unsupported routes are neutral. If the own-profile link
cannot be identified, profiles default to consuming. Editors take precedence;
a blank, unfocused composer does not turn the feed into creating time. On X and LinkedIn, an
editor stops counting as creating once it is scrolled out of view, even if it keeps focus.
LinkedIn's standalone post editor at `/sharing/compose` also counts as creating
while focused. Generic rich-text fields on other routes do not count as post
writing. This editor support measures writing time; it does not add submission
bonuses for the redesigned composer.
Writing direct messages counts as creating on messaging pages and in chat overlays,
including LinkedIn overlays inside open shadow roots. Closed shadow roots are not
inspected. Reading messages on messaging pages stays neutral; unfocused overlays
leave the underlying page's classification unchanged. Sending a direct message earns no
post or comment bonus. Message text is never read or saved.

Only visible, focused documents with trusted input in the last **30 seconds**
count. Time saves roughly every five seconds and splits at local midnight.
Sleep/timer gaps over 15 seconds are discarded, not backfilled. Navigating away
pauses tracking; returning to a cached page requires fresh input and never counts
time spent elsewhere. Closing a tab or browser can lose the last unsaved partial tick.

If saving repeatedly fails, each document keeps at most 64 pending packets, with
at most 64 time segments and 64 actions per packet. At that limit, new measurements
pause instead of growing memory or discarding queued actions. Delivery keeps
retrying; after the backlog drains, fresh trusted input resumes measurement.
Activity during the pause is not backfilled. Pending measurements also expire
when the shared 512-receipt delivery window rolls over. Ambiguous old retries
are discarded instead of counting twice; saved totals remain. Fresh input is
required after a delivery-window reset.

Actions count trusted submit interactions, not proof of server acceptance.
Supported shortcuts are Ctrl/Cmd+Enter in X editors and plain Enter in LinkedIn
comment editors. Keyboard submissions and resulting clicks are deduplicated.
Newlines, composition, repeated keys, and unsupported shortcuts do not count.
Changed markup, translations, or failed submissions can affect accuracy.

```text
score = (createSec + 120 * (posts + replies + comments)) / max(consumeSec, 1)
```

The daily score aggregates recorded sites before calculating. Posts, replies,
and comments receive two minutes of credit. Quotes also count as posts, without
a second bonus. Likes, bookmarks, and reposts receive no score credit. With no
consuming time, the denominator is one second and the score can be large.
The badge is green at 1 or above, yellow at 0.5–1, and red below 0.5.
Charts show active time without action credits.

See the [core contract](core/README.md) and [integration interface](sites/README.md)
for contributor-facing details.

### Reddit tracking

Reddit starts On for fresh installs under **Settings → Websites → Reddit → Limit & track**.
It uses the shared intention, wait and active-time budget, plus creation tracking and
Slow scrolling. Existing saved choices are preserved. Blocking covers HTTP/S `reddit.com` and its subdomains; creation
tracking uses only HTTPS `reddit.com` and `www.reddit.com`. Off restores free
access and native scrolling while retaining history and saved duration.

Scoped Post/Submit clicks count posts and Comment/Reply clicks count comments.
Only recognized forms and light-DOM composers are supported. Message-compose
editors create without submit bonuses; inbox/chat/settings/moderation routes
stay neutral. English labels are recognized. Old/new/mobile/chat subdomains,
shadow-root-only editors, unverified editor shortcuts, votes and awards are
unsupported. Synthetic fixtures do not prove current authenticated markup or
publication.

### TikTok tracking

TikTok starts On for fresh installs under **Settings → Websites → TikTok → Limit & track**.
It uses the shared intention, wait and active-time budget, plus creation tracking and Slow scrolling.
Existing saved choices are preserved.
Blocking covers HTTP/S `tiktok.com` and its subdomains; creation tracking uses only
HTTPS `tiktok.com` and `www.tiktok.com`. Off restores free access and native
scrolling while retaining history and saved duration.

Scoped comment Post controls and plain Enter count comments; upload-caption Post
controls count posts. Positive Like and Save controls count without score credit.
Reading `/messages` is neutral; focused message editors create without submit
bonuses. Upload pages create only while a recognized caption editor is focused.
Mobile hosts, live streams, unsupported shortcuts and ambiguous controls are not
supported. Recognition uses specific `data-e2e` controls and composer structure;
synthetic fixtures do not prove current authenticated markup or publication.

### Instagram tracking

Instagram starts On for fresh installs under **Settings → Websites → Instagram → Limit & track**.
It uses the shared intention, wait and active-time budget, plus creation tracking and Slow scrolling.
Existing saved choices are preserved.
Blocking covers HTTP/S `instagram.com` and its subdomains; creation tracking uses
only HTTPS `instagram.com` and `www.instagram.com`. Off restores free access and
native scrolling while retaining history and saved duration.

Scoped comment Post controls and plain Enter count comments; caption-dialog Share
counts posts, including Reels with rich-text captions. Positive Like and Save
controls count without score credit. Reading Direct stays neutral; focused
supported message editors create without submission
bonuses. English labels are recognized; ambiguous controls, unsupported shortcuts,
and upload steps without a recognized caption submit do not count. Mobile hosts
are unsupported. Synthetic fixtures do not prove current authenticated markup or
publication.

### Facebook tracking

Facebook starts On for fresh installs under **Settings → Websites**; existing saved choices
are preserved. Its **Limit & track** switch controls the same intention, wait, session-time
controls and active-time budget. Access gating covers HTTP/S `facebook.com` and its
subdomains; creation tracking uses only the exact HTTPS hosts `facebook.com` and
`www.facebook.com`. Enabling applies the shared Slow scrolling preference on
consuming pages during access. Off restores unrestricted access and native
scrolling and retains history and saved session times.

A scoped create-post dialog's Post control counts posts; scoped comment/reply
submits and plain Enter in comment editors count comments. Reactions, shares,
editing, and opening a composer do not count as submissions. Reading messages is
neutral; supported focused messaging-page editors create without submit bonuses.
English labels are recognized. Vanity-profile routes, separate Messenger hosts,
mobile hosts, and shadow-root-only editors are unsupported. Synthetic fixtures
do not prove current authenticated markup or publication.

### YouTube tracking

YouTube starts On for fresh installs under **Settings → Websites**; existing saved choices
are preserved. **Limit & track** controls the same intention, wait and active-time budget
as the other sites, with creation tracking and shared Slow scrolling. Access gating covers HTTP/S `youtube.com`
and its subdomains; creation tracking uses only the exact HTTPS hosts
`youtube.com` and `www.youtube.com`. Off restores unrestricted access and native
scrolling, stops new creation measurements, and preserves history and saved duration.

A visible focused `ytd-commentbox` editor counts as creating. Scoped comment-submit
clicks count comments, not proof of publication. Keyboard editor shortcuts, likes,
video uploads, YouTube Studio, mobile hosts, and ambiguous/multiple editors are
unsupported. Playback without recent trusted input is not continuous watch-time
measurement. Settings/account/auth routes remain neutral. Synthetic fixtures do
not prove current authenticated markup.

## Optional all-website time

Enable **Website time** in Settings and approve optional `tabs` and `idle`
permissions. Declining leaves it off; turning it off removes those permissions
and preserves recorded totals.

Only the active HTTP/HTTPS tab in a focused normal window counts. Tracking pauses
when the computer is idle for 30 seconds or locked. Private tabs, background tabs,
browser pages, and extension pages are excluded. Timing is approximate. Tab, focus and idle changes checkpoint elapsed time; a
one-minute alarm checkpoints uninterrupted browsing without keeping the worker
alive. Alarms over 15 seconds late, gaps over 75 seconds, backward clock changes
and browser restarts are not backfilled. Sleep/wake detection remains best-effort;
closing the browser can lose the last uncheckpointed interval.

The dashboard offers today, seven-day, and 30-day domain totals. `www.` is grouped
with the bare hostname; other subdomains stay separate. Tracking starts at opt-in
and does not import browser history. It neither changes the creation score nor
classifies other websites. It can measure browsing on sites with Limit & track
Off, but never limits access or affects the creation score. Its totals are
independent of creation tracking and
must not be added together.

## Local storage and export

Activity and website-time histories use a **30-local-calendar-day** retention
window in `storage.local`. A backward clock or timezone change preserves saved
days that temporarily appear ahead of today; they reappear in selected history
and CSV exports when the local date catches up. New measurements cannot credit
future dates. A shared **4 MiB history budget** and browser quota recovery can
remove oldest whole non-today days sooner, including temporarily ahead-dated
days. If today's records alone cannot fit, saving reports an error instead of
deleting today's history. Settings and access boundaries are not pruned.

**Popup → Share today** previews today's card directly beside the creation
score. Close the preview to return to the compact summary. **Dashboard → Creation
score → Preview share card** also offers **Today** or **Last 7 days (including
today)**. Both create the same local 1200 × 1200 PNG. Review the preview,
choose **Download PNG**, then attach it to a social post. **Copy caption** copies
the matching summary with a clickable `https://createratio.com/` link; if clipboard
access fails, the caption is selected for manual copying. The card includes
CreateRatio branding, rounded creating/consuming time, and detected
post/reply/comment actions. Its approximate creation score is highlighted in the
top right, with an action-credit caveat. Action counts are submission detections,
not confirmed publications; failed submissions and site changes can affect them.
Headlines never infer a trend from a single period or treat action credits as
creating time. Cards and
captions exclude site names, website time, and saved intentions. No data is
uploaded and nothing is posted automatically. Changing the period or clearing
history discards the preview. Each popup or dashboard reuses one 1200 × 1200 canvas for
previewing and PNG encoding, retaining one PNG URL only for downloading. The
preview does not decode that URL into another image. Replacement, clearing, or
encoding failure revokes the previous URL and resets the canvas dimensions;
closing the preview or its page releases both. If the local
date changes while history is loading, PNG and HTML exports stop with a retry
message instead of mixing periods. Explicit Clear history has a separate reset
marker, so ordinary receipt-window rollover preserves ready and pending export
snapshots.

**Download detailed report (HTML)** exports a self-contained printable report
for the same period, using local calendar dates. Reports include
creation/consumption totals, actions, site and daily breakdowns, and a score
calculated from the period's combined totals. Open the
file offline in a browser to review, print, or save as PDF. Today is partial;
missing or cleared days show zero. Reports exclude website time and saved
intentions. Downloaded files contain activity data; share them deliberately.
Existing CSV exports still cover retained history independently of the report
period.

Activity CSV includes retained dates, site IDs, seconds, action counts, and
per-site scores, including history from disabled or removed integrations.
Website-time CSV separately includes dates, domains, and seconds; formula-like
domain names are escaped as text to prevent spreadsheet formula evaluation.
**Clear history** removes both histories after confirmation, invalidates pending
pre-clear measurements in open tabs, and preserves preferences and timed access
sessions. The creation score resets, so sites open only through Above-goal access
are blocked again.
Fresh trusted input is required to resume creation tracking after clearing.
Export regularly for longer retention and
before uninstalling, which removes extension data. Timezone changes affect future
date buckets, not existing records.

**Remember my intentions** is off by default. When enabled, it locally saves the
latest **100 intention texts, sites, and dates**, including cancelled requests.
Turning saving off keeps earlier entries. Review or clear them separately under
**Dashboard → Intentions**. They are not included in either CSV export.

## Chrome Web Store submission

Use the [release guide](../docs/chrome-web-store.md).
The popup, Settings, and access gate link to the
[website privacy policy](https://createratio.com/privacy.html) in a separate tab.
The policy is not bundled with the extension; deploy `../site/privacy.html` to
that publicly accessible HTTPS URL before store submission.
Local-only activity still requires accurate dashboard data disclosures.

## Privacy and permissions

No accounts, remote scripts, analytics, telemetry, or background network requests.
Activity tracking does not save post text, screenshots, usernames, full URLs,
post IDs, or keystroke values. Optional website time saves domains and seconds;
optional intention history saves the text you explicitly submit. Nothing uses
`storage.sync`.

Required permissions are `storage`, `alarms`, and
`declarativeNetRequestWithHostAccess`, plus `scripting` to restore CreateRatio's
own scripts in already-authorized tabs after updates. Host access is limited to HTTP/S X, Twitter
aliases, LinkedIn, TikTok, Instagram, Facebook, YouTube and Reddit, including their subdomains,
for access gating. Creation tracking still uses each site's exact HTTPS hosts.
Expanded host scope can require browser approval when updating.
Optional `tabs` and `idle` permissions are requested only for
all-website time. No browser-history or all-sites host permission is requested.
Chromium restricts aggregate storage to trusted extension contexts; Firefox's
isolated content scripts can technically access extension storage, though this
tracker communicates through background messages. Website scripts cannot access it.

**Send feedback** in store-installed Chrome builds opens the extension's store
reviews page. Reviews are public and handled by Google; no activity data is
attached. Unpacked builds, Edge/Firefox builds and failed store lookups omit the
unavailable feedback control. Privacy policy and Terms of use remain accessible.
Do not include private data or CSV exports in reviews.

## Limitations and verification

This is not an OS firewall or tamper-proof blocker. It can be bypassed by disabling
or uninstalling the extension, another browser/profile, private windows without
it, permission changes, or clock changes. Third-party CDN domains are not blocked,
and unrelated-site subrequests can fall outside narrow host permissions.
Request rules cannot terminate existing connections by themselves; normal expiry
also redirects open tabs. Embedded frames remain blocked during sessions except
LinkedIn frames initiated by LinkedIn itself.

Chromium blocking has prior live-browser coverage. On 2026-11-20, source-built
bundles at `bb07674` were validated live on Microsoft Edge Stable 142.0.3595.94
and 158.0.4370.33 (both passed the same flows), alongside Firefox 160.0.1, against
signed-out YouTube: blocking, intention entry and a
real one-minute wait (premature click rejected), a 5-minute active budget pausing
off-tab, score dashboard recording consumption, **End session** re-blocking, and
**Limit & track** Off persisting. Store-published builds, signed-in/authenticated
YouTube, and trackpad gestures were not covered. Automated DOM fixtures cannot
confirm current logged-in website markup or real sleep/wake behavior.

Run `pnpm check` and `pnpm check:browser` from the repository root. The browser
journeys prove selected access and history flows in a disposable Chromium profile,
not current logged-in selectors or Firefox/Edge behavior. See the
[verification guide](../docs/testing.md) for setup, focused commands, and manual
release checks.
