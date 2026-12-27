'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { once } = require('node:events');
const { buildSite, PUBLISHED_HTML_PAGES } = require('../build.js');
const { createDevServer } = require('../dev-server.js');
const { HEADER_PLACEHOLDER, FOOTER_PLACEHOLDER, renderHtmlPage } = require('../partials.js');

test('every published page renders unified header and 3-column footer with zero leftover placeholders', t => {
  const output = fs.mkdtempSync(path.join(os.tmpdir(), 'createratio-partials-'));
  t.after(() => fs.rmSync(output, { recursive: true, force: true }));
  buildSite(output);

  for (const page of PUBLISHED_HTML_PAGES) {
    const html = fs.readFileSync(path.join(output, page), 'utf8');
    assert.doesNotMatch(html, /<!-- partial:/, `${page} has no leftover partial markers`);
    assert.doesNotMatch(html, /\{\{[A-Z0-9_]+\}\}/, `${page} has no leftover template tokens`);
    assert.match(html, /<header class="header">/, `${page} renders unified header`);
    assert.match(html, /<footer class="site-footer">/, `${page} renders unified 3-column footer`);
    assert.equal([...html.matchAll(/<div class="site-footer-col">/g)].length, 3, `${page} footer has 3 link columns`);
    if (page === 'index.html') {
      assert.match(html, /data-replay-intro/, 'homepage footer includes Replay intro link');
    } else {
      assert.doesNotMatch(html, /data-replay-intro/, `${page} footer omits Replay intro link`);
    }
  }
});

test('renderHtmlPage resolves relative paths, active-nav state, indentation, and rejects unknown tokens', () => {
  const blogHtml = renderHtmlPage(
    `  <div class="page">\n    ${HEADER_PLACEHOLDER}\n    ${FOOTER_PLACEHOLDER}\n  </div>`,
    'blog/index.html'
  );
  assert.match(blogHtml, /\n    <header class="header">\n/);
  assert.match(
    blogHtml,
    /<a class="plausible-event-name=iOS\+CTA\+Click plausible-event-source=header-nav" href="\.\.\/ios\.html">iPhone app<\/a>/
  );
  assert.match(
    blogHtml,
    /<a class="plausible-event-name=Extension\+CTA\+Click plausible-event-source=header-nav" href="\.\.\/#install">Extension<\/a>/
  );
  assert.match(
    blogHtml,
    /<a class="plausible-event-name=Blog\+Click plausible-event-source=header-nav" href="\.\/" aria-current="page">Blog<\/a>/
  );
  assert.match(blogHtml, /<a href="\.\.\/llms\.txt">AI &amp; agent guide<\/a>/);

  assert.throws(
    () =>
      renderHtmlPage(HEADER_PLACEHOLDER, 'index.html', {
        partials: { header: '<header>{{UNKNOWN_TOKEN}}</header>', footer: '' }
      }),
    /Unknown partial token: \{\{UNKNOWN_TOKEN\}\}/
  );

  assert.throws(
    () => renderHtmlPage('<!-- partial:unknown -->\n<!-- partial:header -->', 'index.html'),
    /unrendered partial placeholder/
  );
  assert.throws(() => renderHtmlPage('<!-- partial:unknown -->', 'index.html'), /unrendered partial placeholder/);
});

test('dev-server compiles live partial edits without restarting', async t => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'createratio-live-partials-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  fs.mkdirSync(path.join(directory, 'partials'));
  fs.writeFileSync(path.join(directory, 'partials', 'header.html'), '<header>v1 {{HOME_HREF}}</header>');
  fs.writeFileSync(path.join(directory, 'partials', 'footer.html'), '<footer>f1</footer>');
  fs.writeFileSync(
    path.join(directory, 'index.html'),
    `<body>\n  ${HEADER_PLACEHOLDER}\n  ${FOOTER_PLACEHOLDER}\n</body>`
  );

  const server = createDevServer(directory);
  t.after(() => new Promise(resolve => server.close(resolve)));
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const base = `http://127.0.0.1:${server.address().port}`;

  const first = await (await fetch(`${base}/`)).text();
  assert.match(first, /<header>v1 \.\//);
  assert.match(first, /<footer>f1<\/footer>/);

  fs.writeFileSync(path.join(directory, 'partials', 'header.html'), '<header>v2 {{IOS_HREF}}</header>');
  const second = await (await fetch(`${base}/`)).text();
  assert.match(second, /<header>v2 ios\.html<\/header>/);
});
