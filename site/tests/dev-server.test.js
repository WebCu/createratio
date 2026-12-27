'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { once } = require('node:events');
const { readFile, mkdtemp, rm, writeFile } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const path = require('node:path');
const { createDevServer } = require('../dev-server.js');
const { addSectionAnchors, buildSite, REDIRECT_HTML_PAGES } = require('../build.js');
const { renderHtmlPage } = require('../partials.js');

const root = path.resolve(__dirname, '../..');

async function start(t, ...args) {
  const server = createDevServer(...args);
  t.after(() => new Promise(resolve => server.close(resolve)));
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return (pathname, method = 'GET', headers = {}) =>
    new Promise((resolve, reject) => {
      const request = http.request(
        { hostname: '127.0.0.1', port: server.address().port, path: pathname, method, headers },
        response => {
          const chunks = [];
          response.on('data', chunk => chunks.push(chunk));
          response.on('end', () => {
            const buffer = Buffer.concat(chunks);
            resolve({ status: response.statusCode, headers: response.headers, body: buffer.toString(), buffer });
          });
          response.on('error', reject);
        }
      );
      request.on('error', reject);
      request.end();
    });
}

test('preview serves every public asset with its MIME type and no caching', async t => {
  const request = await start(t);
  const assets = [
    ['/', 'site/index.html', 'text/html'],
    ['/index.html?preview=1', 'site/index.html', 'text/html'],
    ['/ios.html', 'site/ios.html', 'text/html'],
    ['/blog/', 'site/blog/index.html', 'text/html'],
    ['/blog/index.html', 'site/blog/index.html', 'text/html'],
    ['/blog/intentional-browsing.html', 'site/blog/intentional-browsing.html', 'text/html'],
    ['/blog/slow-scrolling.html', 'site/blog/slow-scrolling.html', 'text/html'],
    ['/blog/creation-vs-consumption-ratio.html', 'site/blog/creation-vs-consumption-ratio.html', 'text/html'],
    ['/blog/vs-site-blockers.html', 'site/blog/vs-site-blockers.html', 'text/html'],
    ['/intentional-browsing.html', 'site/intentional-browsing.html', 'text/html'],
    ['/slow-scrolling.html', 'site/slow-scrolling.html', 'text/html'],
    ['/creation-vs-consumption-ratio.html', 'site/creation-vs-consumption-ratio.html', 'text/html'],
    ['/vs-site-blockers.html', 'site/vs-site-blockers.html', 'text/html'],
    ['/privacy.html', 'site/privacy.html', 'text/html'],
    ['/ios-privacy.html', 'site/ios-privacy.html', 'text/html'],
    ['/terms.html', 'site/terms.html', 'text/html'],
    ['/llms.txt', 'site/llms.txt', 'text/plain; charset=utf-8'],
    ['/robots.txt', 'site/robots.txt', 'text/plain'],
    ['/sitemap.xml', 'site/sitemap.xml', 'application/xml'],
    ['/styles.css', 'site/styles.css', 'text/css'],
    ['/arrival.js', 'site/arrival.js', 'text/javascript'],
    ['/browser-install.js', 'site/browser-install.js', 'text/javascript'],
    ['/analytics.js', 'site/analytics.js', 'text/javascript'],
    ['/favicon.svg', 'site/favicon.svg', 'image/svg+xml'],
    ['/favicon-48.png', 'site/favicon-48.png', 'image/png'],
    ['/apple-touch-icon.png', 'site/apple-touch-icon.png', 'image/png'],
    ['/og-card.png', 'site/og-card.png', 'image/png'],
    ['/ios-screen-ratio.png', 'site/ios-screen-ratio.png', 'image/png'],
    ['/ios-screen-cutoff.png', 'site/ios-screen-cutoff.png', 'image/png'],
    ['/ios-screen-studio.png', 'site/ios-screen-studio.png', 'image/png'],
    ['/ios-screen-feedpass.png', 'site/ios-screen-feedpass.png', 'image/png'],
    ['/ios-promo-poster-widescreen.jpg', 'site/ios-promo-poster-widescreen.jpg', 'image/jpeg'],
    ['/ios-promo-poster-vertical.jpg', 'site/ios-promo-poster-vertical.jpg', 'image/jpeg'],
    ['/createratio-promo-v3-widescreen.mp4', 'site/createratio-promo-v3-widescreen.mp4', 'video/mp4'],
    ['/createratio-promo-v3-vertical.mp4', 'site/createratio-promo-v3-vertical.mp4', 'video/mp4']
  ];
  for (const [url, file, type] of assets) {
    const response = await request(url);
    const raw = await readFile(path.join(root, file));
    const relative = file.slice('site/'.length);
    const expected = type.startsWith('text/html')
      ? Buffer.from(
          Object.hasOwn(REDIRECT_HTML_PAGES, relative)
            ? renderHtmlPage(raw.toString('utf8'), relative)
            : addSectionAnchors(renderHtmlPage(raw.toString('utf8'), relative)),
          'utf8'
        )
      : raw;
    assert.equal(response.status, 200, url);
    assert.deepEqual(response.buffer, expected, url);
    assert.ok(response.headers['content-type'].startsWith(type), url);
    assert.equal(response.headers['content-length'], String(expected.length));
    assert.equal(response.headers['cache-control'], 'no-store');
    assert.equal(response.headers['x-content-type-options'], 'nosniff');
  }
  const head = await request('/', 'HEAD');
  assert.equal(head.status, 200);
  assert.equal(head.body, '');
  assert.ok(Number(head.headers['content-length']) > 0);
});

test('built preview delivers discoverable agent and crawler assets without exposing the checkout', async t => {
  const directory = await mkdtemp(path.join(tmpdir(), 'createratio-discovery-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  buildSite(directory);
  const request = await start(t, directory);
  const homepage = (await request('/')).body;
  assert.match(homepage, /<link rel="alternate" type="text\/plain" href="llms.txt"/);
  assert.match(homepage, /<a href="llms.txt">/);
  const schemaDoc = JSON.parse(homepage.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/)[1]);
  assert.equal(schemaDoc['@context'], 'https://schema.org');
  assert.ok(Array.isArray(schemaDoc['@graph']));
  const schema = schemaDoc['@graph'].find(entity => entity['@type'] === 'SoftwareApplication');
  assert.ok(schema);
  assert.equal(new URL(schema.url).protocol, 'https:');
  for (const link of schema.downloadUrl) assert.ok(homepage.includes(`href="${link}"`));
  for (const link of schema.sameAs) assert.ok(homepage.includes(`href="${link}"`));
  for (const [url, type] of [
    ['/llms.txt', 'text/plain; charset=utf-8'],
    ['/robots.txt', 'text/plain'],
    ['/sitemap.xml', 'application/xml']
  ]) {
    const response = await request(url);
    assert.equal(response.status, 200);
    assert.ok(response.headers['content-type'].startsWith(type));
    assert.equal(response.body, await readFile(path.join(root, 'site', url.slice(1)), 'utf8'));
    const head = await request(url, 'HEAD');
    assert.equal(head.status, 200);
    assert.equal(head.body, '');
    assert.equal(head.headers['content-length'], response.headers['content-length']);
  }
  const robots = (await request('/robots.txt')).body;
  const sitemapURL = new URL(robots.match(/^Sitemap: (.+)$/m)[1]);
  const sitemap = await request(sitemapURL.pathname);
  assert.equal(sitemap.status, 200);
  for (const [, loc] of sitemap.body.matchAll(/<loc>([^<]+)<\/loc>/g)) {
    const url = new URL(loc);
    assert.equal(url.origin, schema.url.replace(/\/$/, ''));
    assert.equal((await request(url.pathname)).status, 200);
  }
  const guide = (await request('/llms.txt')).body;
  for (const [, href] of guide.matchAll(/\]\((https:\/\/[^)]+)\)/g)) {
    const url = new URL(href);
    if (url.origin === new URL(schema.url).origin) assert.equal((await request(url.pathname)).status, 200);
  }
  assert.equal((await request('/README.md')).status, 404);
});

test('preview rejects non-public files, traversal, and write methods', async t => {
  const request = await start(t);
  for (const url of [
    '/missing',
    '/.env',
    '/.git/config',
    '/README.md',
    '/tests/',
    '/dev-server.js',
    '/partials.js',
    '/partials/header.html',
    '/partials/footer.html',
    '/LICENSE',
    '/../LICENSE',
    '/%2e%2e/LICENSE',
    '/__proto__',
    '/constructor'
  ]) {
    assert.equal((await request(url)).status, 404, url);
  }
  for (const method of ['POST', 'PUT', 'DELETE']) {
    const response = await request('/', method);
    assert.equal(response.status, 405);
    assert.equal(response.headers.allow, 'GET, HEAD');
  }
});

test('preview reads live edits and handles missing assets without crashing', async t => {
  const directory = await mkdtemp(path.join(tmpdir(), 'createratio-preview-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const request = await start(t, directory);
  assert.equal((await request('/')).status, 404);
  await writeFile(path.join(directory, 'index.html'), 'first');
  assert.equal((await request('/')).body, 'first');
  await writeFile(path.join(directory, 'index.html'), 'updated');
  assert.equal((await request('/')).body, 'updated');
  await writeFile(path.join(directory, 'LICENSE'), 'notice');
  assert.equal((await request('/LICENSE')).status, 404);
});

test('legal pages are discoverable and their local links and anchors resolve', async t => {
  const request = await start(t);
  const homepage = (await request('/')).body;
  const origin = 'https://createratio.com';
  const privacy = (await request('/privacy.html')).body;
  for (const [page, other, from, hasLicense] of [
    ['privacy', 'terms', homepage, true],
    ['terms', 'privacy', homepage, true]
  ]) {
    assert.ok(from.includes(`href="${page}.html"`), `${page} is linked`);
    const html = (await request(`/${page}.html`)).body;
    assert.ok(html.includes(`href="${other}.html"`), `${page} links to ${other}`);
    if (hasLicense) {
      assert.ok(
        html.includes('href="https://github.com/WebCu/createratio/blob/main/LICENSE"'),
        `${page} links to the GitHub MIT license`
      );
    }
    for (const [, href] of html.matchAll(/<a\b[^>]*\bhref="([^"]+)"/g)) {
      const url = new URL(href, `${origin}/${page}.html`);
      if (url.origin !== origin) continue;
      const target = await request(url.pathname + url.search);
      assert.equal(target.status, 200, `${page}: ${href}`);
      if (url.hash) {
        assert.ok(
          target.body.includes(`id="${decodeURIComponent(url.hash.slice(1))}"`),
          `${page}: ${href} has a target`
        );
      }
    }
  }
  const iosPrivacy = (await request('/ios-privacy.html')).body;
  assert.ok(
    iosPrivacy.includes('<meta http-equiv="refresh" content="0; url=/privacy.html#iphone-app">'),
    'ios-privacy redirects to /privacy.html#iphone-app'
  );
  assert.ok(
    iosPrivacy.includes('<link rel="canonical" href="https://createratio.com/privacy.html#iphone-app">'),
    'ios-privacy canonical points to https://createratio.com/privacy.html#iphone-app'
  );
  assert.ok(iosPrivacy.includes('href="/privacy.html#iphone-app"'), 'ios-privacy has fallback link');
  assert.ok(privacy.includes('id="iphone-app"'), 'privacy.html contains iphone-app anchor');
  assert.ok(
    privacy.includes('href="https://developer.chrome.com/docs/webstore/program-policies/limited-use"'),
    'privacy links to current Chrome Web Store Limited Use policy'
  );
  assert.ok(
    !privacy.includes('https://developer.chrome.com/docs/webstore/program-policies/user-data"'),
    'privacy does not link to deprecated Chrome Web Store user-data URL'
  );
  for (const page of ['popup', 'settings', 'blocked']) {
    const html = await readFile(path.join(root, 'extension/src/pages', page, `${page}.html`), 'utf8');
    assert.ok(html.includes(`href="${origin}/privacy.html"`), `${page} links to privacy`);
  }
  const settings = await readFile(path.join(root, 'extension/src/pages/settings/settings.html'), 'utf8');
  assert.match(settings, /href="https:\/\/createratio\.com\/terms\.html" target="_blank" rel="noopener noreferrer"/);
});

test('preview supports byte-range requests for promo video playback', async t => {
  const request = await start(t);
  const full = await readFile(path.join(root, 'site/createratio-promo-v3-widescreen.mp4'));

  const partial = await request('/createratio-promo-v3-widescreen.mp4', 'GET', { Range: 'bytes=0-1' });
  assert.equal(partial.status, 206);
  assert.equal(partial.headers['accept-ranges'], 'bytes');
  assert.equal(partial.headers['content-type'], 'video/mp4');
  assert.equal(partial.headers['content-range'], `bytes 0-1/${full.length}`);
  assert.equal(partial.headers['content-length'], '2');
  assert.deepEqual(partial.buffer, full.subarray(0, 2));

  const suffix = await request('/createratio-promo-v3-widescreen.mp4', 'GET', { Range: 'bytes=-16' });
  assert.equal(suffix.status, 206);
  assert.equal(suffix.headers['content-range'], `bytes ${full.length - 16}-${full.length - 1}/${full.length}`);
  assert.deepEqual(suffix.buffer, full.subarray(full.length - 16));

  const headWithRange = await request('/createratio-promo-v3-widescreen.mp4', 'HEAD', { Range: 'bytes=0-15' });
  assert.equal(headWithRange.status, 200);
  assert.equal(headWithRange.headers['content-length'], String(full.length));
  assert.equal(headWithRange.headers['accept-ranges'], 'bytes');
  assert.equal(headWithRange.body, '');

  const invalid = await request('/createratio-promo-v3-widescreen.mp4', 'GET', {
    Range: `bytes=${full.length + 10}-`
  });
  assert.equal(invalid.status, 416);
  assert.equal(invalid.headers['content-range'], `bytes */${full.length}`);
});
