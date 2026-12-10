'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { mkdir, writeFile } = require('node:fs/promises');

test('built extension keeps focused settings, narrow tasks and history readable', async t => {
  const {
    launch,
    evaluate,
    eventually,
    click,
    clickByRole,
    findByRole,
    openSettingsSection,
    seedAccess,
    selectAllText,
    typeAhead,
    withFailureArtifacts
  } = await import('./chromium.mjs');
  const browser = await launch(path.resolve(__dirname, '../../dist/chrome'));
  const inspect = (page, source) => evaluate(browser, page.session, source);
  const checkVersion = async page => {
    const version = await inspect(
      page,
      '(() => { const label = document.querySelector("#extension-version"); return { text: label.textContent, visible: label.checkVisibility(), manifest: chrome.runtime.getManifest().version }; })()'
    );
    assert.equal(version.text, 'v' + version.manifest);
    assert.equal(version.visible, true);
  };
  const pageAt = async (url, width) => {
    const page = await browser.page('about:blank');
    await browser.cdp.send(
      'Emulation.setDeviceMetricsOverride',
      { width, height: 844, deviceScaleFactor: 1, mobile: false },
      page.session
    );
    await browser.cdp.send('Page.addScriptToEvaluateOnNewDocument', { source: 'Math.random = () => 0;' }, page.session);
    await browser.cdp.send('Page.navigate', { url: browser.origin + url }, page.session);
    await eventually(
      () => inspect(page, 'document.readyState === "complete" && document.querySelector("#error")?.hidden'),
      'extension document ready'
    );
    return page;
  };
  const noOverflow = async page => {
    const sizes = await inspect(
      page,
      '({ width: innerWidth, document: document.documentElement.scrollWidth, body: document.body.scrollWidth })'
    );
    assert.ok(sizes.document <= sizes.width && sizes.body <= sizes.width, JSON.stringify(sizes));
  };
  const key = async (page, name, code) => {
    const details = { key: name, code: name, windowsVirtualKeyCode: code };
    await browser.cdp.send(
      'Input.dispatchKeyEvent',
      { type: 'keyDown', ...details, ...(name === 'Enter' ? { text: '\r' } : {}) },
      page.session
    );
    await browser.cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', ...details }, page.session);
  };
  const focusDuration = async (page, name) => {
    await browser.cdp.send('Target.activateTarget', { targetId: page.targetId });
    const node = await findByRole(browser, page, 'combobox', 'Session time for ' + name);
    await browser.cdp.send('DOM.focus', { backendNodeId: node.backendDOMNodeId }, page.session);
  };
  const customDuration = async (page, site, value) => {
    await focusDuration(page, site.name);
    await typeAhead(browser, page, 'c');
    await eventually(
      () =>
        inspect(
          page,
          `!document.querySelector('#custom-duration-site-${site.id}').hidden && document.activeElement.id === 'customMinutes-site-${site.id}'`
        ),
      'custom duration editor focused'
    );
    await selectAllText(browser, page);
    await browser.cdp.send('Input.insertText', { text: String(value) }, page.session);
    await clickByRole(browser, page, 'button', 'Save custom session time for ' + site.name);
    await eventually(
      () =>
        inspect(
          page,
          `document.querySelector('#accessMinutes-site-${site.id}').value === '${value}' && document.querySelector('#custom-duration-site-${site.id}').hidden`
        ),
      site.name + ' custom duration saved'
    );
  };
  const journey = (name, run) => t.test(name, () => withFailureArtifacts(browser, name, run));
  try {
    const midday = new Date();
    midday.setHours(12, 0, 0, 0);
    await browser.setTime(midday.getTime());
    await journey('the intention field is discoverable without scrolling', async () => {
      for (const width of [390, 320]) {
        const page = await pageAt('/blocked.html?site=x', width);
        await eventually(() => inspect(page, '!document.querySelector("#begin").disabled'), 'gate ready');
        const field = await inspect(
          page,
          '({ top: document.querySelector("#reason").getBoundingClientRect().top, viewport: innerHeight, scroll: scrollY })'
        );
        assert.equal(field.scroll, 0);
        assert.ok(field.top >= 0 && field.top < field.viewport - 24, JSON.stringify({ width, ...field }));
        await noOverflow(page);
      }
    });
    await journey('popup shows all access actions without session-time controls', async () => {
      for (const width of [400, 320]) {
        const page = await pageAt('/popup.html', width);
        await eventually(
          () => inspect(page, 'document.querySelectorAll(".access-row").length === 7'),
          'popup populated'
        );
        await checkVersion(page);
        assert.equal(
          await inspect(page, 'document.querySelectorAll("#access-sites input, #access-sites select").length'),
          0
        );
        const sizes = await inspect(
          page,
          '[...document.querySelectorAll("#date, .caption, .goal small, .blocking .section-label > span, .access-row small, .popup-links a, .popup-links button")].map(element => parseFloat(getComputedStyle(element).fontSize))'
        );
        assert.ok(sizes.every(size => size >= 12));
        const lastAction = await findByRole(browser, page, 'button', 'Request access to Reddit');
        await browser.cdp.send('DOM.focus', { backendNodeId: lastAction.backendDOMNodeId }, page.session);
        assert.equal(
          await inspect(
            page,
            '(() => { const main = document.querySelector("main").getBoundingClientRect(); const button = document.activeElement.getBoundingClientRect(); const footer = document.querySelector("footer").getBoundingClientRect(); return document.activeElement.closest(".access-row") === document.querySelector(".access-row:last-child") && button.top >= main.top && button.bottom <= main.bottom && main.bottom <= footer.top && footer.bottom <= innerHeight; })()'
          ),
          true,
          'keyboard focus reveals the last action without covering the persistent footer'
        );
        await noOverflow(page);
      }
    });
    await journey('unpacked Settings hides store feedback without hiding privacy and terms', async () => {
      const page = await pageAt('/settings.html', 320);
      await eventually(() => inspect(page, '!!document.querySelector("#track-x")'), 'Settings ready');
      await checkVersion(page);
      assert.equal(
        await inspect(page, '(async () => (await chrome.management.getSelf()).installType)()'),
        'development'
      );
      assert.deepEqual(
        await inspect(
          page,
          '["feedback", "feedback-privacy"].map(id => getComputedStyle(document.getElementById(id)).display)'
        ),
        ['none', 'none']
      );
      for (const target of ['privacy.html', 'terms.html']) {
        const link = await inspect(
          page,
          `(() => { const node = document.querySelector('.feedback a[href="https://createratio.com/${target}"]'); return { visible: node.getClientRects().length > 0, target: node.target, rel: node.rel }; })()`
        );
        assert.equal(link.visible, true);
        assert.equal(link.target, '_blank');
        assert.equal(link.rel, 'noopener noreferrer');
      }
      await noOverflow(page);
    });
    await journey('section navigation waits for the initial preference-backed layout', async () => {
      const page = await browser.page('about:blank');
      await browser.cdp.send(
        'Page.addScriptToEvaluateOnNewDocument',
        {
          source: `(() => {
        const send = chrome.runtime.sendMessage.bind(chrome.runtime); let first = true;
        chrome.runtime.sendMessage = async message => {
          const reply = await send(message);
          if (message.type === 'snapshot' && first) {
            first = false;
            await new Promise(resolve => {
              globalThis.snapshotHeld = true;
              const finish = () => { globalThis.snapshotHeld = false; resolve(); };
              document.addEventListener('mousemove', finish, { once: true });
              setTimeout(finish, 800);
            });
          }
          return reply;
        };
      })();`
        },
        page.session
      );
      await browser.cdp.send('Page.navigate', { url: browser.origin + '/settings.html' }, page.session);
      await eventually(() => inspect(page, 'globalThis.snapshotHeld === true'), 'initial snapshot held');
      await openSettingsSection(browser, page, 'data');
      assert.equal(await inspect(page, 'document.querySelectorAll("#site-settings select").length'), 14);
      assert.equal(await inspect(page, 'document.querySelector("#data-settings").open'), true);
      assert.ok(await findByRole(browser, page, 'button', 'Clear history'));
    });
    await journey('native settings sections isolate tasks and keep policy details keyboard accessible', async () => {
      const page = await pageAt('/settings.html', 390);
      await eventually(() => inspect(page, '!!document.querySelector("#track-x")'), 'Settings ready');
      assert.deepEqual(
        await inspect(page, '[...document.querySelectorAll(".settings-section")].map(section => section.open)'),
        [true, false, false, false]
      );
      assert.equal(await inspect(page, 'document.querySelector(".policy-details").open'), false);
      await click(browser, page, '.policy-details summary');
      assert.equal(await inspect(page, 'document.querySelector(".policy-details").open'), true);
      assert.equal(await inspect(page, 'document.hasFocus() && document.activeElement.tagName === "SUMMARY"'), true);
      await key(page, 'Enter', 13);
      assert.equal(await inspect(page, 'document.querySelector(".policy-details").open'), false);
      await openSettingsSection(browser, page, 'browsing');
      assert.equal(await inspect(page, 'document.querySelector("#websites-settings").open'), false);
      assert.ok(await findByRole(browser, page, 'switch', 'Slow scrolling'));
      await openSettingsSection(browser, page, 'privacy');
      assert.equal(await inspect(page, 'document.querySelector("#browsing-settings").open'), false);
      assert.ok(await findByRole(browser, page, 'switch', 'Remember my intentions'));
      await openSettingsSection(browser, page, 'data');
      assert.equal(await inspect(page, 'document.querySelector("#privacy-settings").open'), false);
      assert.ok(await findByRole(browser, page, 'button', 'Export activity CSV'));
      await noOverflow(page);
    });
    await journey('failed custom saves keep the draft and visible feedback until a successful retry', async () => {
      const page = await pageAt('/settings.html', 320);
      await eventually(() => inspect(page, '!!document.querySelector("#accessMinutes-site-x")'), 'Settings ready');
      await inspect(
        page,
        `(() => {
        const send = chrome.runtime.sendMessage.bind(chrome.runtime); let fail = true;
        chrome.runtime.sendMessage = message => {
          if (message.type === 'access-duration' && fail) { fail = false; return Promise.resolve({ ok: false, error: 'Could not save session time. Try again.' }); }
          return send(message);
        };
      })()`
      );
      await focusDuration(page, 'X');
      await typeAhead(browser, page, 'c');
      await eventually(
        () => inspect(page, 'document.activeElement.id === "customMinutes-site-x"'),
        'custom editor focused'
      );
      await selectAllText(browser, page);
      await browser.cdp.send('Input.insertText', { text: '17' }, page.session);
      await clickByRole(browser, page, 'button', 'Save custom session time for X');
      await eventually(
        () =>
          inspect(
            page,
            '!document.querySelector("#error").hidden && !document.querySelector("#custom-save-site-x").disabled'
          ),
        'failed save acknowledged'
      );
      assert.equal(await inspect(page, 'document.querySelector("#customMinutes-site-x").value'), '17');
      assert.equal(await inspect(page, 'document.querySelector("#custom-duration-site-x").hidden'), false);
      assert.equal(
        await inspect(
          page,
          '(() => { const box = document.querySelector(".settings-feedback").getBoundingClientRect(); return box.top >= 0 && box.bottom <= innerHeight; })()'
        ),
        true
      );
      const directory = process.env.BROWSER_ARTIFACT_DIR || path.resolve(__dirname, '../../dist/browser-artifacts');
      await mkdir(directory, { recursive: true });
      const capture = await browser.cdp.send('Page.captureScreenshot', { format: 'png' }, page.session);
      await writeFile(path.join(directory, 'settings-failed-save.png'), Buffer.from(capture.data, 'base64'));
      await clickByRole(browser, page, 'button', 'Save custom session time for X');
      await eventually(
        () =>
          inspect(
            page,
            'document.querySelector("#custom-duration-site-x").hidden && document.querySelector("#error").hidden && document.querySelector("#accessMinutes-site-x").value === "17"'
          ),
        'retry saves the draft'
      );
      await noOverflow(page);
    });
    await journey(
      'session and intention wait layouts align with defaults and keep custom wait resets usable',
      async () => {
        const sites = require('../sites/index.js').sites.filter(site => site.gated);
        await seedAccess(
          browser,
          sites.map(site => site.id),
          {
            trackedSites: sites.map(site => site.id),
            accessMinutes: 5,
            waitMinutes: 5,
            siteOverrides: {},
            allowAboveGoal: false
          }
        );
        for (const width of [1100, 760, 400, 320]) {
          const page = await pageAt('/settings.html', width);
          await eventually(
            () => inspect(page, 'document.querySelectorAll("#site-settings select").length === 14'),
            'paired time controls ready'
          );
          const columns = await inspect(
            page,
            `(() => {
          const rect = id => document.getElementById(id).getBoundingClientRect().toJSON();
          return ['', ...${JSON.stringify(sites.map(site => site.id))}].map(site => {
            const suffix = site ? 'site-' + site : 'default';
            return { site, session: rect('accessMinutes-' + suffix), wait: rect('waitMinutes-' + suffix) };
          });
        })()`
          );
          for (const { site, session, wait } of columns) {
            if (width <= 400) {
              assert.ok(wait.top > session.bottom, `${width}: ${site || 'Default'} selectors stack`);
              assert.ok(Math.abs(session.left - wait.left) < 1, `${width}: stacked selectors share a column`);
            } else {
              assert.ok(Math.abs(session.top - wait.top) < 1, `${width}: ${site || 'Default'} selectors share a row`);
              assert.ok(wait.left > session.right, `${width}: intention wait follows session time`);
            }
            assert.ok(
              Math.abs(session.left - columns[0].session.left) < 1 && Math.abs(wait.left - columns[0].wait.left) < 1,
              `${width}: ${site || 'Default'} follows the default columns`
            );
          }
          for (const site of [{ id: '', name: 'Default' }, ...sites]) {
            await findByRole(browser, page, 'combobox', 'Session time for ' + site.name);
            await findByRole(browser, page, 'combobox', 'Intention wait for ' + site.name);
          }
          if (width > 720) {
            const headings = await inspect(
              page,
              '[...document.querySelectorAll(".site-column-headings > span")].map(node => ({ text: node.textContent, left: node.getBoundingClientRect().left }))'
            );
            assert.deepEqual(
              headings.map(heading => heading.text),
              ['Website', 'Session time', 'Intention wait', 'Limit & track']
            );
            assert.ok(
              Math.abs(headings[1].left - columns[0].session.left) < 1 &&
                Math.abs(headings[2].left - columns[0].wait.left) < 1
            );
          } else {
            assert.equal(
              await inspect(
                page,
                '[...document.querySelectorAll("#default-settings .site-preference-field > label, #site-settings .site-preference-field > label")].every(label => label.getBoundingClientRect().height > 1)'
              ),
              true
            );
          }
          await browser.cdp.send('Target.activateTarget', { targetId: page.targetId });
          const waitMenu = await findByRole(browser, page, 'combobox', 'Intention wait for X');
          await browser.cdp.send('DOM.focus', { backendNodeId: waitMenu.backendDOMNodeId }, page.session);
          await typeAhead(browser, page, 'c');
          await eventually(
            () => inspect(page, 'document.activeElement.id === "customWaitMinutes-site-x"'),
            'custom wait editor focused'
          );
          await selectAllText(browser, page);
          await browser.cdp.send('Input.insertText', { text: '7' }, page.session);
          await clickByRole(browser, page, 'button', 'Save custom intention wait for X');
          await eventually(
            () =>
              inspect(
                page,
                'document.querySelector("#waitMinutes-site-x").value === "7" && document.querySelector("#custom-wait-duration-site-x").hidden'
              ),
            'custom wait saved'
          );
          await noOverflow(page);
          await clickByRole(browser, page, 'button', 'Use Default intention wait for X');
          await eventually(
            () =>
              inspect(
                page,
                'document.querySelector("#waitMinutes-site-x").value === "default" && document.querySelector("#wait-reset-x").hidden'
              ),
            'wait reset to Default'
          );
          await noOverflow(page);
        }
      }
    );
    await journey('Settings duration labels fit their closed menus', async () => {
      const sites = require('../sites/index.js')
        .sites.filter(site => site.gated)
        .map(site => site.id);
      await seedAccess(browser, sites, {
        trackedSites: sites,
        accessMinutes: 240,
        waitMinutes: 240,
        siteOverrides: { linkedin: { accessMinutes: 240, waitMinutes: 240 } }
      });
      const clipped = [];
      for (const width of [320, 380, 400, 480, 721, 1242]) {
        const page = await pageAt('/settings.html', width);
        await eventually(
          () =>
            inspect(
              page,
              `['accessMinutes', 'waitMinutes'].every(field =>
                document.querySelector('#' + field + '-site-x')?.selectedOptions[0]?.textContent === 'Default · 240 min' &&
                document.querySelector('#' + field + '-site-linkedin')?.selectedOptions[0]?.textContent === '240 min')`
            ),
          'long inherited and custom durations ready'
        );
        const menus = await inspect(
          page,
          `(() => {
            const measure = document.createElement('span');
            Object.assign(measure.style, { position: 'fixed', visibility: 'hidden', whiteSpace: 'pre' });
            document.body.append(measure);
            const sizes = [...document.querySelectorAll('#default-settings select, #site-settings select')].map(select => {
              const style = getComputedStyle(select);
              Object.assign(measure.style, {
                fontFamily: style.fontFamily,
                fontSize: style.fontSize,
                fontWeight: style.fontWeight,
                fontVariantNumeric: style.fontVariantNumeric
              });
              const label = select.selectedOptions[0].textContent;
              measure.textContent = label;
              const available = select.getBoundingClientRect().width - [style.paddingLeft, style.paddingRight,
                style.borderLeftWidth, style.borderRightWidth].reduce((sum, size) => sum + parseFloat(size), 0);
              return { id: select.id, label, available, needed: measure.getBoundingClientRect().width };
            });
            measure.remove();
            return sizes;
          })()`
        );
        assert.equal(menus.length, (sites.length + 1) * 2);
        for (const { id, label, available, needed } of menus) {
          if (needed > available) clipped.push(`${width}px ${id}: ${label} needs ${needed}px, has ${available}px`);
        }
        await noOverflow(page);
      }
      assert.deepEqual(clipped, []);
    });
    await journey('all site menus and switches persist at narrow widths without exposing custom fields', async () => {
      const sites = require('../sites/index.js').sites;
      const catalog = sites.filter(site => site.gated),
        trackingOnly = sites.filter(site => !site.gated);
      for (const width of [320, 390]) {
        const page = await pageAt('/settings.html', width);
        await eventually(
          () => inspect(page, 'document.querySelectorAll("#site-settings select").length === 14'),
          'catalog menus rendered'
        );
        assert.equal(
          await inspect(page, 'document.querySelector("#tracking-only-section").hidden'),
          trackingOnly.length === 0
        );
        assert.deepEqual(
          await inspect(page, '[...document.querySelectorAll("#site-settings > li")].map(row => row.dataset.site)'),
          catalog.map(site => site.id)
        );
        assert.deepEqual(
          await inspect(
            page,
            '[...document.querySelectorAll("#tracking-only-settings > li")].map(row => row.dataset.site)'
          ),
          trackingOnly.map(site => site.id)
        );
        assert.equal(
          await inspect(
            page,
            '[...document.querySelectorAll("input[type=number]")].filter(input => input.getClientRects().length).length'
          ),
          0
        );
        for (const { id, name } of catalog) {
          assert.equal(await inspect(page, `document.querySelector('#track-${id}').checked`), true);
          assert.equal(await inspect(page, `document.querySelector('#accessMinutes-site-${id}').disabled`), false);
          await clickByRole(browser, page, 'switch', 'Limit & track on ' + name);
          await eventually(
            () =>
              inspect(
                page,
                `!document.querySelector('#track-${id}').checked && document.querySelector('#accessMinutes-site-${id}').disabled`
              ),
            name + ' disabled'
          );
        }
        await browser.cdp.send('Page.reload', {}, page.session);
        await eventually(
          () =>
            inspect(
              page,
              'document.querySelectorAll("#site-settings input[type=checkbox]").length === 7 && document.querySelectorAll("#site-settings input:checked").length === 0'
            ),
          'saved Off switches survive reload'
        );
        for (const { id, name } of catalog) {
          await clickByRole(browser, page, 'switch', 'Limit & track on ' + name);
          await eventually(
            () =>
              inspect(
                page,
                `document.querySelector('#track-${id}').checked && !document.querySelector('#accessMinutes-site-${id}').disabled`
              ),
            name + ' enabled'
          );
        }
        await browser.cdp.send('Page.reload', {}, page.session);
        await eventually(
          () => inspect(page, 'document.querySelectorAll("#site-settings input:checked").length === 7'),
          'saved On switches survive reload'
        );
        await focusDuration(page, 'X');
        await typeAhead(browser, page, 'c');
        await eventually(
          () => inspect(page, 'document.activeElement.id === "customMinutes-site-x"'),
          'custom editor focused'
        );
        await selectAllText(browser, page);
        await browser.cdp.send('Input.insertText', { text: '17' }, page.session);
        await evaluate(
          browser,
          browser.worker,
          `(async () => { const { settings } = await chrome.storage.local.get('settings'); await chrome.storage.local.set({ settings: { ...settings, allowAboveGoal: ${width === 320} } }); })()`
        );
        await eventually(
          () => inspect(page, `document.querySelector('#allow-above-goal').checked === ${width === 320}`),
          'external settings refresh'
        );
        assert.equal(
          await inspect(
            page,
            'document.activeElement.id === "customMinutes-site-x" && document.activeElement.value === "17"'
          ),
          true
        );
        await clickByRole(browser, page, 'button', 'Cancel custom session time for X');
        assert.equal(await inspect(page, 'document.querySelector("#custom-duration-site-x").hidden'), true);
        await noOverflow(page);
      }
    });
    await journey(
      'Settings duration menus save presets, arbitrary custom times and inherited defaults without altering current budgets',
      async () => {
        const sites = require('../sites/index.js').sites.filter(site => site.gated);
        await seedAccess(
          browser,
          sites.map(site => site.id),
          { trackedSites: sites.map(site => site.id), accessMinutes: 5, siteOverrides: {}, allowAboveGoal: false }
        );
        const page = await pageAt('/settings.html', 1000);
        await eventually(() => inspect(page, '!!document.querySelector("#accessMinutes-default")'), 'Settings ready');
        await focusDuration(page, 'Default');
        await typeAhead(browser, page, '1');
        await eventually(
          () =>
            inspect(
              page,
              'document.querySelector("#accessMinutes-default").value === "10" && !document.querySelector("#accessMinutes-default").disabled'
            ),
          'preset saved'
        );
        assert.equal(
          await evaluate(
            browser,
            browser.worker,
            'chrome.storage.local.get("settings").then(data => data.settings.accessMinutes)'
          ),
          10
        );
        for (const [index, site] of sites.entries()) await customDuration(page, site, 17 + index);
        const stored = await evaluate(browser, browser.worker, 'chrome.storage.local.get(["settings", "_access"])');
        for (const [index, site] of sites.entries()) {
          assert.equal(stored.settings.siteOverrides[site.id].accessMinutes, 17 + index);
          assert.equal(stored._access[site.id].remainingMs, 300000, 'editing time does not change a running session');
        }
        assert.equal(
          await inspect(
            page,
            '(() => { const notice = document.querySelector("#save-status").getBoundingClientRect(); return notice.top >= 0 && notice.bottom <= innerHeight; })()'
          ),
          true
        );
        await focusDuration(page, 'X');
        await typeAhead(browser, page, 'd');
        await eventually(
          () =>
            inspect(
              page,
              'document.querySelector("#accessMinutes-site-x").value === "default" && !document.querySelector("#accessMinutes-site-x").disabled'
            ),
          'Default restored'
        );
        assert.equal(
          await evaluate(
            browser,
            browser.worker,
            'chrome.storage.local.get("settings").then(data => Object.hasOwn(data.settings.siteOverrides?.x || {}, "accessMinutes"))'
          ),
          false
        );
        await browser.cdp.send('Page.reload', {}, page.session);
        await eventually(
          () => inspect(page, 'document.querySelector("#accessMinutes-site-instagram")?.value === "20"'),
          'custom duration survives reload'
        );
        await noOverflow(page);
      }
    );
    await journey('narrow history exposes readable values instead of shrinking the chart', async () => {
      await evaluate(
        browser,
        browser.worker,
        'chrome.storage.local.set({ [Core.localDate()]: { x: { createSec: 2880, consumeSec: 1920, posts: 2 } } })'
      );
      const page = await pageAt('/dashboard.html', 320);
      await eventually(
        () => inspect(page, 'document.querySelectorAll("#chart-table tbody tr").length === 7'),
        'history populated'
      );
      const table = await inspect(
        page,
        '(() => { const table = document.querySelector("#chart-table"), rect = table.parentElement.getBoundingClientRect(); return { width: rect.width, height: rect.height, sizes: [...table.querySelectorAll("th, td")].map(element => parseFloat(getComputedStyle(element).fontSize)), last: [...table.querySelector("tbody").lastElementChild.children].map(element => element.textContent) }; })()'
      );
      assert.ok(table.width >= 200 && table.height > 100);
      assert.ok(table.sizes.every(size => size >= 12));
      assert.deepEqual(table.last.slice(1), ['48.00', '32.00']);
      await noOverflow(page);
    });
    await journey('dashboard score never paints into the daily target at any width', async () => {
      for (const [stats, text] of [
        [{ createSec: 0 }, '0.00'],
        [{ createSec: 120 }, '120.00'],
        [{ createSec: 86400 }, '86400.00'],
        [{ createSec: 86400, posts: 300 }, '122400.00'],
        [{ createSec: 86400, posts: 7614 }, '1000080.00']
      ]) {
        await evaluate(
          browser,
          browser.worker,
          `chrome.storage.local.set({ [Core.localDate()]: { x: ${JSON.stringify(stats)} } })`
        );
        for (const width of [320, 360, 400, 480, 600, 601, 1280]) {
          const page = await pageAt('/dashboard.html', width);
          await eventually(
            () => inspect(page, `document.querySelector("#score").textContent === "${text}"`),
            `${text} score rendered`
          );
          const box = await inspect(
            page,
            '(() => { const range = document.createRange(); range.selectNodeContents(document.querySelector("#score")); const rect = element => { const { left, right, top, bottom } = element.getBoundingClientRect(); return { left, right, top, bottom }; }; const label = document.createRange(); label.selectNodeContents(document.querySelector(".goal small")); return { lines: range.getClientRects().length, labelLines: label.getClientRects().length, score: rect(range), goal: rect(document.querySelector(".goal")), card: rect(document.querySelector("#score-card")), size: parseFloat(getComputedStyle(document.querySelector("#score")).fontSize) }; })()'
          );
          const detail = JSON.stringify({ text, width, ...box });
          const { score, goal, card } = box;
          const overlaps =
            score.left < goal.right && goal.left < score.right && score.top < goal.bottom && goal.top < score.bottom;
          assert.equal(overlaps, false, detail);
          assert.ok(score.left >= card.left && score.right <= card.right, detail);
          assert.equal(box.lines, 1, detail);
          assert.equal(box.labelLines, 1, detail);
          assert.ok(box.size >= 32, detail);
          await noOverflow(page);
          await browser.cdp.send('Target.closeTarget', { targetId: page.targetId });
        }
      }
    });
    assert.deepEqual(browser.errors, []);
  } finally {
    await browser.cleanup();
  }
});
