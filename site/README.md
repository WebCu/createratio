# CreateRatio website

A standalone static landing page. No framework or remote script CDN.
Website analytics are separate from the analytics-free browser extension.

## Installation links

The hero and installation section link directly to the
[Chrome Web Store listing](https://chromewebstore.google.com/detail/kopbjmlmjpnkekffalpbjfhmbhgbgamk)
and [Firefox Add-ons listing](https://addons.mozilla.org/en-US/firefox/addon/createratio/),
without requiring JavaScript. Source instructions remain under **Build from source**;
Edge is a development build, not a published store release.

For recognized desktop Chrome and Firefox, `browser-install.js` shows only the
matching install button and opens its installation instructions. Other store links
remain available in the installation instructions. Mobile, unrecognized browsers,
and disabled JavaScript show both install buttons. Detection uses the browser's
reported identity, not a capability guarantee; browsers that disguise themselves
can be misidentified.
Browser identity is neither stored nor sent; detection calls no external services.

## Preview

From the repository root, using stable Node.js 24.x and pnpm 12.x:

```sh
pnpm install --frozen-lockfile
pnpm preview
```

Open [http://127.0.0.1:4173](http://127.0.0.1:4173).
Use `WEB_PORT=4174 pnpm preview` to change the port.

With Docker and Compose 2.24 or newer:

```sh
./bin/dev.sh --no-proxy
```

This also binds only to loopback. If you already run a shared Traefik proxy on
port 80 with its Docker provider and external `devproxy` network, `./bin/dev.sh`
serves [http://createratio.localhost](http://createratio.localhost). The launcher
does not install a proxy.

Ctrl-C stops a foreground preview. Compose options pass through to the launcher.
To remove containers:

```sh
docker compose --env-file /dev/null -f docker-compose.yml down
```

For proxy mode, also pass `-f docker-compose.dev-proxy.yml` before `down`.
If your editor replaces mounted files on save, rerun the launcher with
`--force-recreate`.

Previews serve only public assets, not the checkout, environment
files, documentation, or tests. The Docker mounts are read-only; the launcher
does not load a local `.env`. Export `WEB_PORT` explicitly to override it.
Compose is for local development, not production hosting.

## Build

```sh
pnpm build:site
```

Publish **`dist/site/`** with a static host, not the source directory. The build
copies public assets (including `privacy.html` and `terms.html`) and the Plausible license notice, fingerprints the
locally served Plausible module and analytics loader, and rewrites their imports.
Website and extension builds are independent. Hosting credentials and
account-specific deployment configuration do not belong in source control.

The unified privacy policy is at `/privacy.html` (covering the website, browser
extension, and iPhone app under `#iphone-app`); terms are at `/terms.html`. Both
are linked from the homepage and extension Settings, cross-link to each other,
and have no analytics scripts. `/ios-privacy.html` redirects to
`/privacy.html#iphone-app` so existing App Store Connect and TestFlight links
continue to work. Terms preserve MIT commercial reuse and distinguish
the free extension from any future optional paid service. See the
[legal-page maintenance notes](../docs/privacy-policy-notes.md) and
[release guide](../docs/chrome-web-store.md); verify both deployed HTTPS URLs
before release and use the privacy URL in Chrome Web Store.

## AI and crawler discovery

The homepage includes a canonical URL and static SoftwareApplication JSON-LD.
`/llms.txt`, linked in the head and footer, summarizes verified product behavior,
installation, privacy, and the existing extension UI workflow for browser agents.
It is guidance, not an API or a guarantee that an AI service will use it.
`/robots.txt` permits crawling and points to `/sitemap.xml` for public HTML pages.
All three files ship in static builds and source/Docker previews; keep them current
with product changes. The guide never exposes local extension data.

Follow the [metadata and crawlability checklist](../docs/seo.md) when changing
public pages. Run `node --test site/tests/seo.test.js` for metadata, canonical,
and sitemap regression checks; deployed response checks remain separate.

## Announcements and listing screenshots

Edit `marketing/release.json` and run `pnpm marketing` from the repository root
to generate store copy, a social post, and real extension screenshots with
synthetic data. Review outputs in `dist/marketing/`; nothing is published
automatically. See the [listing kit guide](../docs/marketing.md) for capture
requirements and publication.

## Analytics

`analytics.js` loads the official `@plausible-analytics/tracker` only on
`createratio.com` and `www.createratio.com`. Local previews and other hostnames
never load it or send events.

The website sends pageviews, engagement, and tagged conversion events
(`plausible-event-name=...` classes on key CTAs and the Kit signup form) on
public content pages (`index.html`, `ios.html`, and `blog/*.html`) to
`https://plausible.io/api/event`. Legal pages (`privacy.html`, `terms.html`) and redirect stubs
(`ios-privacy.html`, etc.) load no analytics scripts. No cookies are
used, blocked analytics or disabled JavaScript do not affect the page, and
this tracker is not included in extension builds.

When testing the production landing page, set
`localStorage.plausible_ignore = 'true'` in the browser console and reload the
page to exclude future visits. This does not delete analytics already collected.

## Accessibility and verification

`arrival.js` progressively enhances native scrolling. Without JavaScript or CSS
mask support, content remains readable. Reduced-motion preferences, keyboard
navigation, a skip link, and direct anchors are supported. The opening identifies
the extension and immediately offers **Meet CreateRatio**, a native content link.
With JavaScript and mask support, an unmodified click offers a slow, 2.8-second
reveal. Completion focuses the main content; manual interruption does not move
focus. Reduced motion and unsupported masks keep native anchor navigation.
The link also works without JavaScript. The activity graphic and notifications
are illustrative, not personal data or live measurements.

Run `pnpm test` and the [website verification checks](../docs/testing.md#website).
The distributed site includes the Plausible tracker's license notice.
