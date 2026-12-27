'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { loadPartials, renderHtmlPage } = require('./partials.js');

const REDIRECT_HTML_PAGES = {
  'intentional-browsing.html': 'blog/intentional-browsing.html',
  'slow-scrolling.html': 'blog/slow-scrolling.html',
  'creation-vs-consumption-ratio.html': 'blog/creation-vs-consumption-ratio.html',
  'vs-site-blockers.html': 'blog/vs-site-blockers.html'
};

const STATIC_ASSETS = [
  'ios.html',
  'blog/index.html',
  'blog/intentional-browsing.html',
  'blog/slow-scrolling.html',
  'blog/creation-vs-consumption-ratio.html',
  'blog/vs-site-blockers.html',
  ...Object.keys(REDIRECT_HTML_PAGES),
  'privacy.html',
  'ios-privacy.html',
  'terms.html',
  'llms.txt',
  'robots.txt',
  'sitemap.xml',
  'styles.css',
  'arrival.js',
  'browser-install.js',
  'favicon.svg',
  'favicon-48.png',
  'apple-touch-icon.png',
  'og-card.png',
  'ios-screen-ratio.png',
  'ios-screen-cutoff.png',
  'ios-screen-studio.png',
  'ios-screen-feedpass.png',
  'ios-promo-poster-widescreen.jpg',
  'ios-promo-poster-vertical.jpg',
  'createratio-promo-v3-widescreen.mp4',
  'createratio-promo-v3-vertical.mp4'
];

const PUBLISHED_HTML_PAGES = [
  'index.html',
  ...STATIC_ASSETS.filter(name => name.endsWith('.html') && !Object.hasOwn(REDIRECT_HTML_PAGES, name))
];

function buildSite(output = path.resolve(__dirname, '../dist/site')) {
  fs.rmSync(output, { recursive: true, force: true });
  fs.mkdirSync(output, { recursive: true });
  function writeHashedScript(name, bytes) {
    const hash = createHash('sha256').update(bytes).digest('hex').slice(0, 12);
    const filename = `${name}-${hash}.js`;
    fs.writeFileSync(path.join(output, filename), bytes);
    return `./${filename}`;
  }

  const trackerSource = require.resolve('@plausible-analytics/tracker');
  const tracker = writeHashedScript('plausible', fs.readFileSync(trackerSource));
  const analyticsSource = fs
    .readFileSync(path.join(__dirname, 'analytics.js'), 'utf8')
    .replace("'@plausible-analytics/tracker'", JSON.stringify(tracker));
  const analytics = writeHashedScript('analytics', analyticsSource);
  const partials = loadPartials(path.join(__dirname, 'partials'));
  const { version } = JSON.parse(fs.readFileSync(path.join(__dirname, '../package.json'), 'utf8'));
  const source = fs.readFileSync(path.join(__dirname, 'index.html'), 'utf8');
  const html = renderHtmlPage(source, 'index.html', { partials })
    .replace('src="analytics.js"', `src="${analytics}"`)
    .replace(/"softwareVersion":\s*"[^"]+"/, `"softwareVersion": ${JSON.stringify(version)}`);
  fs.writeFileSync(path.join(output, 'index.html'), html);
  for (const name of STATIC_ASSETS) {
    const sourcePath = path.join(__dirname, name);
    const destination = path.join(output, name);
    fs.mkdirSync(path.dirname(destination), { recursive: true });
    if (name.endsWith('.html') && !Object.hasOwn(REDIRECT_HTML_PAGES, name)) {
      const rendered = renderHtmlPage(fs.readFileSync(sourcePath, 'utf8'), name, { partials });
      fs.writeFileSync(destination, rendered);
    } else {
      fs.copyFileSync(sourcePath, destination);
    }
  }
  fs.copyFileSync(path.join(path.dirname(trackerSource), 'LICENSE.md'), path.join(output, 'plausible-MIT.txt'));
}

if (require.main === module) buildSite();
module.exports = { buildSite, PUBLISHED_HTML_PAGES, REDIRECT_HTML_PAGES, STATIC_ASSETS };
