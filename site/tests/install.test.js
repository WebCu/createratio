'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { buildSite } = require('../build.js');

const listings = [
  ['https://chromewebstore.google.com/detail/kopbjmlmjpnkekffalpbjfhmbhgbgamk', 'Add to Chrome'],
  ['https://addons.mozilla.org/en-US/firefox/addon/createratio/', 'Add to Firefox']
];

function verifyInstallation(html) {
  const hero = html.split('<section class="hero"')[1].split('</section>')[0];
  assert.match(hero, /<article class="product-card product-card-extension" id="install">/);
  const buttons = [
    ...hero.matchAll(/<a class="button[^"]*" data-browser="(?:chrome|firefox)" href="([^"]+)">([^<]+)<\/a>/g)
  ];
  assert.deepEqual(
    buttons.map(([, href, label]) => [href, label]),
    listings,
    'installation has plain Chrome and Firefox links that work without JavaScript'
  );
  assert.match(
    hero,
    /href="https:\/\/github\.com\/WebCu\/createratio\/blob\/main\/extension\/README\.md">Other browsers &amp; source<\/a>/
  );
  assert.doesNotMatch(html, /<section class="install"/);
  assert.doesNotMatch(html, /For now, install from source|Install from source<\/a>/);
}

test('the source and built landing page offer Chrome and Firefox listings with source alternatives', t => {
  verifyInstallation(fs.readFileSync(path.join(__dirname, '../index.html'), 'utf8'));
  const output = fs.mkdtempSync(path.join(os.tmpdir(), 'createratio-install-'));
  t.after(() => fs.rmSync(output, { recursive: true, force: true }));
  buildSite(output);
  const html = fs.readFileSync(path.join(output, 'index.html'), 'utf8');
  verifyInstallation(html);
  assert.match(html, /<script src="browser-install\.js" defer><\/script>/);
  assert.equal(
    fs.readFileSync(path.join(output, 'browser-install.js'), 'utf8'),
    fs.readFileSync(path.join(__dirname, '../browser-install.js'), 'utf8')
  );
});
