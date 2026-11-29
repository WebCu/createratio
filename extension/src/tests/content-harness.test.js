'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const integrations = require('../../sites/index.js');
const { catalogWithIntegration } = require('./content-harness.js');

test('injected catalog vetting preserves well-formed-ID rejection', () => {
  for (const catalog of [
    catalogWithIntegration(integrations),
    catalogWithIntegration(integrations, { id: 'example' })
  ]) {
    for (const id of [undefined, null, 42, '', 'Example'])
      assert.equal(catalog.validVettedSiteId(id), false, String(id));
  }
  const catalog = catalogWithIntegration(integrations, { id: 'example' });
  assert.equal(catalog.validVettedSiteId('example'), true);
  assert.equal(catalog.validVettedSiteId('x'), true);
  assert.equal(catalog.validVettedSiteId('retired'), false);
});
