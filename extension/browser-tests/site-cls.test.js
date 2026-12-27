'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { buildSite, PUBLISHED_HTML_PAGES } = require('../../site/build.js');

test('every published site page stays within the 0.01 CLS budget on desktop and mobile', async t => {
  const { CLS_BUDGET, VIEWPORTS, checkSiteCls } = await import('../../site/check-cls.mjs');
  const output = fs.mkdtempSync(path.join(os.tmpdir(), 'createratio-site-cls-'));
  t.after(() => fs.rmSync(output, { recursive: true, force: true }));
  buildSite(output);
  const { budget, results } = await checkSiteCls(output);
  assert.equal(budget, CLS_BUDGET);
  assert.equal(budget, 0.01);
  assert.equal(results.length, PUBLISHED_HTML_PAGES.length * VIEWPORTS.length);
  for (const result of results) {
    assert.ok(result.cls <= 0.01, `${result.page} (${result.viewport}) CLS ${result.cls} exceeded 0.01`);
  }
});

test('CLS budget check rejects a page that introduces a layout shift above 0.01', async t => {
  const { checkSiteCls } = await import('../../site/check-cls.mjs');
  const output = fs.mkdtempSync(path.join(os.tmpdir(), 'createratio-site-cls-regression-'));
  t.after(() => fs.rmSync(output, { recursive: true, force: true }));
  buildSite(output);
  const pagePath = path.join(output, 'terms.html');
  const html = fs.readFileSync(pagePath, 'utf8');
  const shiftScript = `<script>window.addEventListener('load', () => { setTimeout(() => { const banner = document.createElement('div'); banner.style.height = '260px'; banner.textContent = 'Injected shift'; document.body.prepend(banner); }, 500); });</script>`;
  fs.writeFileSync(pagePath, html.replace('</body>', `${shiftScript}</body>`));
  await assert.rejects(
    () => checkSiteCls(output, { pages: ['terms.html'] }),
    /Site CLS budget exceeded \(<= 0\.01\):[\s\S]*terms\.html \(desktop\)/
  );
});

test('CLS budget check does not hang on offscreen loading="lazy" images', async t => {
  const { checkSiteCls } = await import('../../site/check-cls.mjs');
  const output = fs.mkdtempSync(path.join(os.tmpdir(), 'createratio-site-cls-lazy-'));
  t.after(() => fs.rmSync(output, { recursive: true, force: true }));
  buildSite(output);
  const pagePath = path.join(output, 'terms.html');
  const html = fs.readFileSync(pagePath, 'utf8');
  const lazyOffscreen = `<div style="margin-top:4000px"><img src="og-card.png" loading="lazy" width="1200" height="630" alt=""></div>`;
  fs.writeFileSync(pagePath, html.replace('</body>', `${lazyOffscreen}</body>`));
  const { results } = await checkSiteCls(output, { pages: ['terms.html'] });
  assert.equal(results.length, 2);
  for (const result of results) {
    assert.ok(result.cls <= 0.01);
  }
});

test('CLS budget check rejects missing output directory or missing HTML page', async t => {
  const { checkSiteCls } = await import('../../site/check-cls.mjs');
  const output = fs.mkdtempSync(path.join(os.tmpdir(), 'createratio-site-cls-missing-'));
  t.after(() => fs.rmSync(output, { recursive: true, force: true }));
  await assert.rejects(() => checkSiteCls(path.join(output, 'does-not-exist')), /ENOENT/);
  await assert.rejects(() => checkSiteCls(output, { pages: ['index.html'] }), /Missing built HTML page for CLS check/);
});
