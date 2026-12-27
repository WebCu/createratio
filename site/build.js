'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { loadPartials, renderHtmlPage } = require('./partials.js');

const REDIRECT_HTML_PAGES = {
  'intentional-browsing.html': 'blog/intentional-browsing.html',
  'slow-scrolling.html': 'blog/slow-scrolling.html',
  'creation-vs-consumption-ratio.html': 'blog/creation-vs-consumption-ratio.html',
  'vs-site-blockers.html': 'blog/vs-site-blockers.html',
  'ios-privacy.html': 'privacy.html#iphone-app'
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

const NAMED_ENTITIES = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: '\u00a0',
  middot: '\u00b7',
  lsquo: '\u2018',
  rsquo: '\u2019',
  ldquo: '\u201c',
  rdquo: '\u201d',
  ndash: '\u2013',
  mdash: '\u2014'
};

function decodeHtmlEntities(value) {
  return value.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (match, entity) => {
    if (entity[0] === '#') {
      const codePoint = entity[1].toLowerCase() === 'x' ? parseInt(entity.slice(2), 16) : parseInt(entity.slice(1), 10);
      return Number.isInteger(codePoint) && codePoint >= 0 && codePoint <= 0x10ffff
        ? String.fromCodePoint(codePoint)
        : match;
    }
    const decoded = NAMED_ENTITIES[entity.toLowerCase()];
    return decoded === undefined ? match : decoded;
  });
}

function escapeHtmlAttribute(value) {
  return value.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function headingPlainText(innerHtml) {
  return decodeHtmlEntities(innerHtml.replace(/<[^>]+>/g, ' '))
    .replace(/\s+/g, ' ')
    .trim();
}

function slugifyHeading(text) {
  const slug = text
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/['\u2018\u2019]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return slug || 'section';
}

function maskHtmlComments(html) {
  let result = '';
  let cursor = 0;
  while (cursor < html.length) {
    const start = html.indexOf('<!--', cursor);
    if (start === -1) {
      result += html.slice(cursor);
      break;
    }
    result += html.slice(cursor, start);
    const end = html.indexOf('-->', start + 4);
    if (end === -1) {
      result += ' '.repeat(html.length - start);
      break;
    }
    result += ' '.repeat(end + 3 - start);
    cursor = end + 3;
  }
  return result;
}

function collectExistingIds(html) {
  const ids = new Set();
  const withoutComments = maskHtmlComments(html);
  for (const [tag] of withoutComments.matchAll(/<[a-zA-Z][^>]*>/g)) {
    for (const [, doubleQuoted, singleQuoted, unquoted] of tag.matchAll(
      /(?:^|\s)id\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/gi
    )) {
      const id = decodeHtmlEntities((doubleQuoted ?? singleQuoted ?? unquoted ?? '').trim());
      if (id) ids.add(id);
    }
  }
  return ids;
}

function addSectionAnchors(html) {
  const masked = maskHtmlComments(html);
  const mainMatch = /<main\b[^>]*>[\s\S]*?<\/main>/i.exec(masked);
  if (!mainMatch) return html;
  const mainStart = mainMatch.index;
  const mainEnd = mainStart + mainMatch[0].length;
  const usedIds = collectExistingIds(html);
  const transformedMain = html
    .slice(mainStart, mainEnd)
    .replace(
      /<!--[\s\S]*?-->|<nav\b[^>]*>[\s\S]*?<\/nav>|<div\s+class="section-heading">[\s\S]*?<\/div>|<(h[23])\b([^>]*)>([\s\S]*?)<\/\1>/gi,
      (match, tag, rawAttrs, innerHtml) => {
        if (!tag) return match;
        if (/<a\b/i.test(innerHtml)) return match;
        const text = headingPlainText(innerHtml);
        if (!text) return match;
        const idMatch = /(?:^|\s)(id\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))/i.exec(rawAttrs);
        let id = idMatch ? decodeHtmlEntities((idMatch[2] ?? idMatch[3] ?? idMatch[4] ?? '').trim()) : '';
        let attrs = rawAttrs;
        if (!id) {
          const base = slugifyHeading(text);
          id = base;
          let suffix = 2;
          while (usedIds.has(id)) {
            id = `${base}-${suffix}`;
            suffix += 1;
          }
          usedIds.add(id);
          const idAttr = `id="${escapeHtmlAttribute(id)}"`;
          attrs = idMatch ? rawAttrs.replace(idMatch[1], idAttr) : `${rawAttrs} ${idAttr}`;
        }
        const href = `#${encodeURIComponent(id)}`;
        const label = escapeHtmlAttribute(`Link to section: ${text}`);
        const anchor = `<a class="section-anchor" href="${href}" aria-label="${label}"><span aria-hidden="true">#</span></a>`;
        return `<div class="section-heading"><${tag}${attrs}>${innerHtml}</${tag}>${anchor}</div>`;
      }
    );
  return `${html.slice(0, mainStart)}${transformedMain}${html.slice(mainEnd)}`;
}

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
  const analyticsFilename = analytics.slice(2);
  function rewriteAnalyticsScript(html, pageName) {
    const depth = pageName.split('/').length - 1;
    const sourcePrefix = depth > 0 ? '../'.repeat(depth) : '';
    const builtPrefix = depth > 0 ? sourcePrefix : './';
    return html.replace(`src="${sourcePrefix}analytics.js"`, `src="${builtPrefix}${analyticsFilename}"`);
  }
  const partials = loadPartials(path.join(__dirname, 'partials'));
  const { version } = JSON.parse(fs.readFileSync(path.join(__dirname, '../package.json'), 'utf8'));
  const source = fs.readFileSync(path.join(__dirname, 'index.html'), 'utf8');
  const html = addSectionAnchors(
    rewriteAnalyticsScript(renderHtmlPage(source, 'index.html', { partials }), 'index.html').replace(
      /"softwareVersion":\s*"[^"]+"/,
      `"softwareVersion": ${JSON.stringify(version)}`
    )
  );
  fs.writeFileSync(path.join(output, 'index.html'), html);
  for (const name of STATIC_ASSETS) {
    const sourcePath = path.join(__dirname, name);
    const destination = path.join(output, name);
    fs.mkdirSync(path.dirname(destination), { recursive: true });
    if (name.endsWith('.html') && !Object.hasOwn(REDIRECT_HTML_PAGES, name)) {
      const rendered = rewriteAnalyticsScript(
        renderHtmlPage(fs.readFileSync(sourcePath, 'utf8'), name, { partials }),
        name
      );
      fs.writeFileSync(destination, addSectionAnchors(rendered));
    } else {
      fs.copyFileSync(sourcePath, destination);
    }
  }
  fs.copyFileSync(path.join(path.dirname(trackerSource), 'LICENSE.md'), path.join(output, 'plausible-MIT.txt'));
}

if (require.main === module) buildSite();
module.exports = {
  addSectionAnchors,
  buildSite,
  decodeHtmlEntities,
  PUBLISHED_HTML_PAGES,
  REDIRECT_HTML_PAGES,
  slugifyHeading,
  STATIC_ASSETS
};
