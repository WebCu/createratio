# Website metadata and crawlability

Keep public pages identifiable, linkable, and readable by browsers and crawlers.

## Every website PR

- Keep one descriptive title, a unique description, one primary heading, and
  an absolute self-canonical on each published page. The homepage canonical is
  `https://createratio.com/`, not `/index.html` or the www hostname.
- Keep essential content and installation links in HTML without JavaScript.
  Use clear language and verified product claims.
- Keep homepage Open Graph and Twitter text aligned with page metadata.
  Preserve the homepage's static `SoftwareApplication` JSON-LD and keep its
  name and URL consistent with the social metadata and canonical URL.
- When adding or removing a page, update `site/build.js`, the public allowlist
  in `site/dev-server.js`, Docker mounts, and `site/sitemap.xml`. Use only
  canonical URLs in the sitemap. Omit `lastmod` unless a meaningful
  content-modification date can be maintained.
- Preserve working internal links, keyboard/mobile access, reduced motion,
  and fast delivery. Follow the [website checks](testing.md#website).

Run `node --test site/tests/seo.test.js` for the focused checks, `pnpm check:site`
for the built SEO/AEO validator, `pnpm check:site:cls` for the mobile and desktop
layout-stability (`CLS <= 0.01`) budget check, and `pnpm check` before merging.
Existing PR CI runs these checks automatically across `test-and-build` and
`browser-journeys`. They verify built-page metadata, JSON-LD, canonical, internal
links, sitemap and `llms.txt` coverage, layout stability, and GET/HEAD delivery of
crawl files in source and built previews. They do not prove live CDN behavior.

## After deployment

Check `/`, `/ios.html`, `/blog/`, `/blog/intentional-browsing.html`, `/blog/slow-scrolling.html`, `/blog/creation-vs-consumption-ratio.html`, `/blog/vs-site-blockers.html`, `/privacy.html`, `/terms.html`, `/robots.txt`, and `/sitemap.xml` (plus redirect stub `/ios-privacy.html`) on
`https://createratio.com`: successful HTTP responses, appropriate content types,
no unexpected redirects, and no unintended `noindex` HTML or `X-Robots-Tag`
response header. Confirm the www hostname redirects to the canonical hostname
and a nonexistent page returns 404, not the homepage. Inspect the deployed
canonical and JSON-LD, not just the local source.

## References

- [Google: canonical URLs](https://developers.google.com/search/docs/crawling-indexing/consolidate-duplicate-urls)
- [Google: sitemap guidance](https://developers.google.com/search/docs/crawling-indexing/sitemaps/build-sitemap)
- [Schema.org: SoftwareApplication](https://schema.org/SoftwareApplication)
